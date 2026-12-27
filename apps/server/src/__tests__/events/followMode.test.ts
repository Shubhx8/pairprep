import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import { createServer, type Server as HttpServer } from "node:http";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import {
  attachSocketServer,
  type SocketServerInstance,
} from "../../events/socketServer.js";
import { presenceTracker } from "../../events/presenceTracker.js";
import { followTracker } from "../../events/followTracker.js";
import {
  followRateLimiter,
  followStopRateLimiter,
} from "../../events/followRateLimiter.js";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { UserModel } from "../../models/users.js";
import { config } from "../../config.js";
import { SESSION_COOKIE_NAME } from "../../middleware/session.js";
import * as sessionPrincipal from "../../auth/sessionPrincipal.js";
import { EventErrorCode, type EventAck, type RoomJoinAckData } from "@pairprep/shared";
import {
  FollowClientEventName,
  FollowServerEventName,
  type FollowStartAckData,
  type FollowStopAckData,
  type FollowUpdatedPayload,
} from "@pairprep/shared/follow";

function signExpressSessionCookie(val: string, secret: string): string {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(val)
    .digest("base64")
    .replace(/=+$/, "");
  return `s:${val}.${sig}`;
}

function waitForEvent<T>(
  socket: ClientSocket,
  eventName: string,
  timeoutMs = 3000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for event "${eventName}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(eventName, handler);
  });
}

function emitWithAck<T>(
  socket: ClientSocket,
  eventName: string,
  payload: unknown
): Promise<EventAck<T>> {
  return new Promise<EventAck<T>>((resolve) => {
    socket.emit(eventName, payload, (ack: EventAck<T>) => {
      resolve(ack);
    });
  });
}

describe("T22 Follow Mode — Socket.IO relay, presence gate, re-hydration, multi-tab & cleanup", () => {
  let httpServer: HttpServer | undefined;
  let socketServer: SocketServerInstance | undefined;
  const activeClients: ClientSocket[] = [];

  const roomId = "507f1f77bcf86cd799439011";
  const otherRoomId = "507f1f77bcf86cd799439099";

  interface TestUser {
    id: string;
    memberDocId: string;
    displayName: string;
    role: "owner" | "editor" | "viewer";
  }

  const userA: TestUser = {
    id: "507f1f77bcf86cd7994390a1",
    memberDocId: "507f1f77bcf86cd7994390b1",
    displayName: "Alice",
    role: "owner",
  };
  const userB: TestUser = {
    id: "507f1f77bcf86cd7994390a2",
    memberDocId: "507f1f77bcf86cd7994390b2",
    displayName: "Sam",
    role: "editor",
  };
  const userC: TestUser = {
    id: "507f1f77bcf86cd7994390a3",
    memberDocId: "507f1f77bcf86cd7994390b3",
    displayName: "Sam", // Duplicate display name — must stay isolated by canonical memberId
    role: "viewer",
  };

  const userBySid = new Map<string, TestUser>();

  beforeAll(() => {
    (config as { SESSION_SECRET?: string }).SESSION_SECRET =
      config.SESSION_SECRET || "test_session_secret_at_least_32_characters_long";
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    presenceTracker.reset();
    followTracker.reset();
    followRateLimiter.reset();
    followStopRateLimiter.reset();
    userBySid.clear();

    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);

    const allUsers = [userA, userB, userC];

    vi.spyOn(UserModel, "findById").mockImplementation(((id: string) => ({
      exec: vi
        .fn()
        .mockResolvedValue(
          allUsers.find((u) => u.id === id) ? { id, disabled: false } : null
        ),
    })) as unknown as never);

    vi.spyOn(RoomModel, "findById").mockImplementation(((id: string) => ({
      exec: vi.fn().mockResolvedValue(
        id === roomId || id === otherRoomId
          ? {
              id,
              _id: id,
              title: "Room",
              slug: "slug12345678901234",
              ownerId: userA.id,
              status: "ended",
            }
          : null
      ),
    })) as unknown as never);

    vi.spyOn(RoomMemberModel, "findOne").mockImplementation(((query: {
      roomId?: string;
      memberId?: string;
    }) => {
      const matched = allUsers.find((u) => u.id === query.memberId);
      const valid =
        matched &&
        (query.roomId === roomId ||
          (query.roomId === otherRoomId && matched.id === userC.id));
      return {
        exec: vi.fn().mockResolvedValue(
          valid
            ? {
                id: matched.memberDocId,
                _id: matched.memberDocId,
                roomId: query.roomId,
                memberId: matched.id,
                displayName: matched.displayName,
                role: matched.role,
                isGuest: false,
              }
            : null
        ),
      };
    }) as unknown as never);

    vi.spyOn(sessionPrincipal, "resolvePrincipalFromCookies").mockImplementation(
      async (cookieHeader) => {
        const sidMatch = /sid_[a-zA-Z0-9_]+/.exec(cookieHeader ?? "");
        const u = sidMatch ? userBySid.get(sidMatch[0]) : undefined;
        if (!u) return { success: false, reason: "unauthenticated" };
        return {
          success: true,
          principal: {
            type: "user",
            id: u.id,
            displayName: u.displayName,
            role: "user",
            user: {
              id: u.id,
              displayName: u.displayName,
              role: "user",
              disabled: false,
            } as unknown as import("../../models/users.js").IUser,
          },
        };
      }
    );
  });

  afterEach(async () => {
    for (const client of activeClients) {
      if (client.connected) client.disconnect();
    }
    activeClients.length = 0;

    if (socketServer) {
      await socketServer.close();
      socketServer = undefined;
    }
    if (httpServer && httpServer.listening) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = undefined;
    }
    presenceTracker.reset();
    followTracker.reset();
    followRateLimiter.reset();
    followStopRateLimiter.reset();
  });

  async function startServer(): Promise<number> {
    httpServer = createServer();
    socketServer = attachSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer!.listen(0, () => resolve()));
    return (httpServer.address() as { port: number }).port;
  }

  async function connectAs(port: number, user: TestUser): Promise<ClientSocket> {
    const rawSid = `sid_${user.id}_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    userBySid.set(rawSid, user);
    const cookieVal = signExpressSessionCookie(rawSid, config.SESSION_SECRET!);
    const client = ioClient(`http://127.0.0.1:${port}`, {
      path: "/socket.io",
      transports: ["websocket"],
      extraHeaders: {
        origin: "http://localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`,
      },
    });
    activeClients.push(client);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Connect timeout")), 5000);
      client.on("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      client.on("connect_error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    return client;
  }

  it("delivers follow:updated ONLY to target sockets (works in ended read-only rooms) and isolates non-targets", async () => {
    const port = await startServer();
    const sockA = await connectAs(port, userA);
    const sockB = await connectAs(port, userB);
    const sockC = await connectAs(port, userC);

    expect((await emitWithAck<RoomJoinAckData>(sockA, "room:join", { roomId })).ok).toBe(
      true
    );
    expect((await emitWithAck<RoomJoinAckData>(sockB, "room:join", { roomId })).ok).toBe(
      true
    );
    expect((await emitWithAck<RoomJoinAckData>(sockC, "room:join", { roomId })).ok).toBe(
      true
    );

    const observerReceived: FollowUpdatedPayload[] = [];
    sockC.on(FollowServerEventName.UPDATED, (p: FollowUpdatedPayload) => {
      observerReceived.push(p);
    });

    const targetStartPromise = waitForEvent<FollowUpdatedPayload>(
      sockA,
      FollowServerEventName.UPDATED
    );
    const startAck = await emitWithAck<FollowStartAckData>(
      sockB,
      FollowClientEventName.START,
      { roomId, targetMemberId: userA.id }
    );
    expect(startAck).toEqual({
      ok: true,
      data: { roomId, targetMemberId: userA.id, active: true },
    });

    const updated = await targetStartPromise;
    expect(updated).toEqual({
      roomId,
      followerMemberId: userB.id,
      followerName: userB.displayName,
      active: true,
    });
    expect(observerReceived).toEqual([]);

    // Stop via follow:stop (ignoring any spoofed targetMemberId)
    const targetStopPromise = waitForEvent<FollowUpdatedPayload>(
      sockA,
      FollowServerEventName.UPDATED
    );
    const stopAck = await emitWithAck<FollowStopAckData>(
      sockB,
      FollowClientEventName.STOP,
      { roomId, targetMemberId: userC.id }
    );
    expect(stopAck).toEqual({ ok: true, data: { roomId, stopped: true } });
    expect(await targetStopPromise).toMatchObject({
      roomId,
      followerMemberId: userB.id,
      active: false,
    });
    // Empty roomId map must be pruned immediately
    expect(followTracker.getRoomCount()).toBe(0);
  });

  it("rejects caller not present in room, self-follow, offline/cross-room target, and enforces rate limit", async () => {
    const port = await startServer();
    const sockA = await connectAs(port, userA);
    const sockB = await connectAs(port, userB);

    // Caller B has NOT called room:join yet
    const notJoinedAck = await emitWithAck<FollowStartAckData>(
      sockB,
      FollowClientEventName.START,
      { roomId, targetMemberId: userA.id }
    );
    expect(notJoinedAck.ok).toBe(false);
    if (!notJoinedAck.ok)
      expect(notJoinedAck.error.code).toBe(EventErrorCode.BAD_REQUEST);

    await emitWithAck<RoomJoinAckData>(sockA, "room:join", { roomId });
    await emitWithAck<RoomJoinAckData>(sockB, "room:join", { roomId });

    // Self-follow rejected
    const selfAck = await emitWithAck<FollowStartAckData>(
      sockA,
      FollowClientEventName.START,
      { roomId, targetMemberId: userA.id }
    );
    expect(selfAck.ok).toBe(false);
    if (!selfAck.ok) expect(selfAck.error.code).toBe(EventErrorCode.BAD_REQUEST);

    // Offline / cross-room target rejected
    const offlineAck = await emitWithAck<FollowStartAckData>(
      sockB,
      FollowClientEventName.START,
      { roomId, targetMemberId: userC.id }
    );
    expect(offlineAck.ok).toBe(false);
    if (!offlineAck.ok) expect(offlineAck.error.code).toBe(EventErrorCode.BAD_REQUEST);

    // Unknown field rejected by Zod .strict()
    const badSchemaAck = await emitWithAck<FollowStartAckData>(
      sockB,
      FollowClientEventName.START,
      { roomId, targetMemberId: userA.id, extra: true }
    );
    expect(badSchemaAck.ok).toBe(false);
    if (!badSchemaAck.ok)
      expect(badSchemaAck.error.code).toBe(EventErrorCode.VALIDATION_ERROR);

    // Exhaust rate limiter (10/10s default when PAIRPREP_E2E !== "1")
    for (let i = 0; i < 8; i++) {
      await emitWithAck(sockB, FollowClientEventName.START, {
        roomId,
        targetMemberId: userA.id,
      });
    }
    const limitedAck = await emitWithAck<FollowStartAckData>(
      sockB,
      FollowClientEventName.START,
      { roomId, targetMemberId: userA.id }
    );
    expect(limitedAck.ok).toBe(false);
    if (!limitedAck.ok) expect(limitedAck.error.code).toBe(EventErrorCode.RATE_LIMITED);
  });

  it("re-hydrates active followers directly onto target Tab 2 on room:join and debounces follower multi-tab", async () => {
    const port = await startServer();
    const sockA1 = await connectAs(port, userA);
    const sockB1 = await connectAs(port, userB);
    const sockB2 = await connectAs(port, userB);
    const sockC = await connectAs(port, userC); // Also named "Sam"

    await emitWithAck(sockA1, "room:join", { roomId });
    await emitWithAck(sockB1, "room:join", { roomId });
    await emitWithAck(sockB2, "room:join", { roomId });
    await emitWithAck(sockC, "room:join", { roomId });

    const a1Events: FollowUpdatedPayload[] = [];
    sockA1.on(FollowServerEventName.UPDATED, (p: FollowUpdatedPayload) =>
      a1Events.push(p)
    );

    // User B follows from Tab 1 -> 0->1 emits active: true
    const firstStart = waitForEvent<FollowUpdatedPayload>(
      sockA1,
      FollowServerEventName.UPDATED
    );
    await emitWithAck(sockB1, FollowClientEventName.START, {
      roomId,
      targetMemberId: userA.id,
    });
    expect((await firstStart).followerMemberId).toBe(userB.id);

    // User B follows from Tab 2 -> stays 1->2, no duplicate emit
    await emitWithAck(sockB2, FollowClientEventName.START, {
      roomId,
      targetMemberId: userA.id,
    });
    // User C (also named "Sam") follows -> distinct memberId emits active: true
    const dupNameStart = waitForEvent<FollowUpdatedPayload>(
      sockA1,
      FollowServerEventName.UPDATED
    );
    await emitWithAck(sockC, FollowClientEventName.START, {
      roomId,
      targetMemberId: userA.id,
    });
    expect((await dupNameStart).followerMemberId).toBe(userC.id);
    expect(a1Events.filter((e) => e.active)).toHaveLength(2);

    // Target opens Tab 2 -> room:join immediately re-hydrates both followers
    const sockA2 = await connectAs(port, userA);
    const a2Rehydrated: FollowUpdatedPayload[] = [];
    sockA2.on(FollowServerEventName.UPDATED, (p: FollowUpdatedPayload) =>
      a2Rehydrated.push(p)
    );
    await emitWithAck(sockA2, "room:join", { roomId });
    await new Promise((r) => setTimeout(r, 50));
    expect(a2Rehydrated.map((e) => e.followerMemberId).sort()).toEqual(
      [userB.id, userC.id].sort()
    );

    // Close User B Tab 1 -> User B still connected via Tab 2, so NO active: false yet
    sockB1.disconnect();
    await new Promise((r) => setTimeout(r, 60));
    expect(a1Events.some((e) => e.followerMemberId === userB.id && !e.active)).toBe(
      false
    );

    // Close User B Tab 2 -> 1->0 emits active: false cleanly
    const bCleared = waitForEvent<FollowUpdatedPayload>(
      sockA1,
      FollowServerEventName.UPDATED
    );
    sockB2.disconnect();
    expect(await bCleared).toMatchObject({ followerMemberId: userB.id, active: false });

    // Disconnect target's last tab -> cleans up User C follow entry & prunes room map
    sockA1.disconnect();
    sockA2.disconnect();
    await new Promise((r) => setTimeout(r, 80));
    expect(followTracker.getRoomCount()).toBe(0);
  });

  it("handles disconnect safely for sockets that never joined or already called room:leave", async () => {
    const port = await startServer();
    const sockNever = await connectAs(port, userA);
    sockNever.disconnect();

    const sockLeft = await connectAs(port, userB);
    await emitWithAck(sockLeft, "room:join", { roomId });
    // Duplicate room:join must not stack disconnect listeners
    await emitWithAck(sockLeft, "room:join", { roomId });
    await emitWithAck(sockLeft, "room:leave", { roomId });
    sockLeft.disconnect();

    await new Promise((r) => setTimeout(r, 50));
    expect(followTracker.getRoomCount()).toBe(0);
  });
});
