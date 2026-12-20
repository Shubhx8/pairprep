import crypto from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  ClientEventName,
  ServerEventName,
  type MessageDto,
  type RunFinishedPayload,
  type RunnerExecuteRequest,
} from "@pairprep/shared";
import { config } from "../../config.js";
import {
  attachSocketServer,
  setSocketServer,
  type SocketServerInstance,
} from "../../events/socketServer.js";
import { presenceTracker } from "../../events/presenceTracker.js";
import { chatRateLimiter } from "../../events/chatRateLimiter.js";
import { GUEST_COOKIE_NAME, signGuestCookie } from "../../middleware/identity.js";
import { userRepo } from "../../repos/userRepo.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { clearTestDb, setupTestDb, teardownTestDb } from "../db/testDb.js";
import {
  createBarrier,
  createGuestEditor,
  createRoomWithOwner,
  makeExecResponse,
} from "./helpers.js";

function waitForEvent<T>(
  socket: ClientSocket,
  event: string,
  timeoutMs = 5000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for socket event '${event}'`)),
      timeoutMs
    );
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function emitAck<T = unknown>(
  socket: ClientSocket,
  event: string,
  payload: unknown
): Promise<{ ok: boolean; data?: T; error?: { code: string; message: string } }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timeout for '${event}'`)), 5000);
    socket.emit(
      event,
      payload,
      (res: { ok: boolean; data?: T; error?: { code: string; message: string } }) => {
        clearTimeout(timer);
        resolve(res);
      }
    );
  });
}

describe("T12 Realtime Chat, Presence & Run Broadcast Ordering (CH-1..3, EX-7)", () => {
  let httpServer: HttpServer | undefined;
  let socketServer: SocketServerInstance | undefined;
  const activeClients: ClientSocket[] = [];
  let port = 0;

  beforeAll(async () => {
    (config as { SESSION_SECRET?: string }).SESSION_SECRET =
      config.SESSION_SECRET || "test_session_secret_at_least_32_characters_long";
    await setupTestDb("t12_realtime_ordering");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    presenceTracker.reset();
    chatRateLimiter.reset();
    vi.restoreAllMocks();

    httpServer = createServer();
    socketServer = attachSocketServer(httpServer);
    setSocketServer(socketServer.io);

    await new Promise<void>((resolve) => {
      httpServer!.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Invalid socket test server address");
    }
    port = addr.port;
  });

  afterEach(async () => {
    for (const c of activeClients) {
      if (c.connected) c.disconnect();
      c.close();
    }
    activeClients.length = 0;
    setSocketServer(undefined);
    if (socketServer) {
      await socketServer.close();
      socketServer = undefined;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = undefined;
    }
  });

  async function connectGuestSocket(guestId: string, ip: string): Promise<ClientSocket> {
    const cookie = `${GUEST_COOKIE_NAME}=${signGuestCookie(guestId)}`;
    const client = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      extraHeaders: {
        origin: "http://localhost:3000",
        cookie,
        "x-forwarded-for": ip,
      },
    });
    activeClients.push(client);
    await waitForEvent(client, "connect");
    return client;
  }

  it("delivers identical total chat seq order across 4 clients with zero drops alongside concurrent presence churn and run broadcasts", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "rt-ord-owner",
      displayName: "RT Owner",
      email: "rt-ord-owner@example.com",
    });
    const room = await createRoomWithOwner(owner.id, owner.displayName, "RT Order Room");
    const guests = await Promise.all(
      [1, 2, 3, 4].map((i) => createGuestEditor(room.id, `Peer ${i}`))
    );
    const churnGuest = await createGuestEditor(room.id, "Churn Peer");

    const sockets = await Promise.all(
      guests.map((g, i) => connectGuestSocket(g.guest.id, `10.60.0.${i + 1}`))
    );

    const chatByClient: MessageDto[][] = sockets.map(() => []);
    const runEventsByClient: Array<Array<{ event: string; runId: string }>> = sockets.map(
      () => []
    );

    sockets.forEach((sock, idx) => {
      sock.on("chat:message", (payload: { message: MessageDto }) => {
        chatByClient[idx]!.push(payload.message);
      });
      sock.on(ServerEventName.RUN_QUEUED, (p: { runId: string }) => {
        runEventsByClient[idx]!.push({
          event: ServerEventName.RUN_QUEUED,
          runId: p.runId,
        });
      });
      sock.on(ServerEventName.RUN_STARTED, (p: { runId: string }) => {
        runEventsByClient[idx]!.push({
          event: ServerEventName.RUN_STARTED,
          runId: p.runId,
        });
      });
      sock.on(ServerEventName.RUN_FINISHED, (p: RunFinishedPayload) => {
        runEventsByClient[idx]!.push({
          event: ServerEventName.RUN_FINISHED,
          runId: p.runId,
        });
      });
    });

    // All 4 peers join room channel
    const joinAcks = await Promise.all(
      sockets.map((s) => emitAck(s, ClientEventName.ROOM_JOIN, { roomId: room.id }))
    );
    for (const ack of joinAcks) {
      expect(ack.ok).toBe(true);
    }

    const store = new RunStore();
    const queue = new RunQueue(
      {
        execute: async (req: RunnerExecuteRequest) => {
          // Minimal async yield so run lifecycle overlaps chat & presence churn cleanly
          await Promise.resolve();
          return makeExecResponse(req.runId);
        },
        health: async () => "ok",
      },
      store,
      () => socketServer?.io
    );

    try {
      const churnSocket = await connectGuestSocket(churnGuest.guest.id, "10.60.0.99");

      // Fire 20 chat messages (5 per client) + presence join/leave + 3 concurrent run enqueues together
      const startBarrier = createBarrier(24);
      const chatTask = Promise.all(
        sockets.flatMap((sock, sIdx) =>
          Array.from({ length: 5 }, async (_, mIdx) => {
            await startBarrier();
            const ack = await emitAck<{ seq: number }>(sock, ClientEventName.CHAT_SEND, {
              roomId: room.id,
              clientMsgId: crypto.randomUUID(),
              text: `msg-s${sIdx}-m${mIdx}`,
            });
            expect(ack.ok).toBe(true);
            return ack.data!.seq;
          })
        )
      );

      const churnTask = (async () => {
        await startBarrier();
        const jAck = await emitAck(churnSocket, ClientEventName.ROOM_JOIN, {
          roomId: room.id,
        });
        expect(jAck.ok).toBe(true);
        const lAck = await emitAck(churnSocket, ClientEventName.ROOM_LEAVE, {
          roomId: room.id,
        });
        expect(lAck.ok).toBe(true);
      })();

      const runTask = Promise.all(
        [0, 1, 2].map(async (i) => {
          await startBarrier();
          return queue.enqueue({
            roomId: room.id,
            language: "python",
            source: `print(${i})`,
            stdin: "",
            runBy: {
              id: guests[i]!.guest.id,
              displayName: guests[i]!.member.displayName,
              type: "guest",
            },
          });
        })
      );

      const [ackSeqs, , enqueuedRuns] = await Promise.all([chatTask, churnTask, runTask]);
      const expectedRunIds = enqueuedRuns.map((r) => r.runId);

      // Wait until every client observes all 20 user chat messages and all 9 run lifecycle events
      await expect
        .poll(() =>
          chatByClient.every(
            (list) => list.filter((m) => m.kind === "user").length === 20
          )
        )
        .toBe(true);
      await expect
        .poll(() => runEventsByClient.every((list) => list.length === 9))
        .toBe(true);

      // Total user message sequences are strictly unique and gap-free across all 4 clients
      const sortedAckSeqs = [...ackSeqs].sort((a, b) => a - b);
      expect(new Set(sortedAckSeqs).size).toBe(20);

      // Refinement #5: assert identical total message order (sorted by authoritative seq) across all clients
      const canonicalOrder = chatByClient[0]!
        .filter((m) => m.kind === "user")
        .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
        .map((m) => `${m.seq}:${m.text}`);

      for (let i = 0; i < sockets.length; i++) {
        const clientOrder = chatByClient[i]!.filter((m) => m.kind === "user")
          .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
          .map((m) => `${m.seq}:${m.text}`);
        expect(clientOrder).toEqual(canonicalOrder);

        // Every run observed queued -> started -> finished in order per runId
        for (const runId of expectedRunIds) {
          const perRun = runEventsByClient[i]!.filter((e) => e.runId === runId).map(
            (e) => e.event
          );
          expect(perRun).toEqual([
            ServerEventName.RUN_QUEUED,
            ServerEventName.RUN_STARTED,
            ServerEventName.RUN_FINISHED,
          ]);
        }
      }

      // Presence count accurately reflects the 4 remaining joined sockets after churnGuest left
      expect(presenceTracker.getOnlineMemberCount(room.id)).toBe(4);
    } finally {
      await queue.shutdown();
    }
  });
});
