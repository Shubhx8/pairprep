import { createServer, type Server as HttpServer } from "node:http";
import WebSocket from "ws";
import * as Y from "yjs";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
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
import { config } from "../../config.js";
import "../../models/index.js";
import { DocUpdateModel } from "../../models/doc_updates.js";
import { GUEST_COOKIE_NAME, signGuestCookie } from "../../middleware/identity.js";
import { docSnapshotRepo } from "../../repos/docSnapshotRepo.js";
import { docUpdateRepo } from "../../repos/docUpdateRepo.js";
import { guestRepo } from "../../repos/guestRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { userRepo } from "../../repos/userRepo.js";
import { ConnectionRateLimiter } from "../../sync/connectionRateLimiter.js";
import {
  attachSyncServer,
  createSyncServer,
  type SyncServerInstance,
} from "../../sync/hocuspocus.js";
import {
  MAX_PENDING_UPDATES_PER_ROOM,
  abortRoomPersistence,
  flushRoom,
  getActiveLoadedDocuments,
  queueUpdate,
} from "../../sync/persistence.js";
import { syncRegistry } from "../../sync/syncRegistry.js";
import { clearTestDb, setupTestDb, teardownTestDb } from "../db/testDb.js";

function createCookieWebSocket(cookie: string) {
  return class CookieWebSocket extends WebSocket {
    constructor(url: string, protocols?: string | string[], options?: object) {
      super(url, protocols, {
        ...options,
        headers: {
          origin: "http://localhost:3000",
          cookie,
          ...((options as { headers?: Record<string, string> })?.headers || {}),
        },
      });
    }
  };
}

async function reconstructPersistedText(roomId: string): Promise<string> {
  const snap = await docSnapshotRepo.getLatestSnapshot(roomId);
  const updates = await docUpdateRepo.getUpdatesSince(roomId, snap?.seq ?? 0);
  const rebuilt = new Y.Doc();
  if (snap?.state && snap.state.length > 0) {
    Y.applyUpdate(rebuilt, new Uint8Array(snap.state));
  }
  for (const u of updates) {
    if (u.update && u.update.length > 0) {
      Y.applyUpdate(rebuilt, new Uint8Array(u.update));
    }
  }
  return rebuilt.getText("monaco").toString();
}

describe("Sync Backpressure Recovery & Batched insertMany Regression", () => {
  let httpServer: HttpServer | undefined;
  let syncServer: SyncServerInstance | undefined;
  let port = 0;
  const wsClients: HocuspocusProviderWebsocket[] = [];
  const providers: HocuspocusProvider[] = [];

  beforeAll(async () => {
    (config as { SESSION_SECRET?: string }).SESSION_SECRET =
      config.SESSION_SECRET || "test_session_secret_at_least_32_characters_long";
    await setupTestDb("sync_backpressure_recovery");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
    syncRegistry.resetAll();

    httpServer = createServer();
    syncServer = attachSyncServer(
      httpServer,
      createSyncServer({
        requireAuth: true,
        rateLimiter: new ConnectionRateLimiter({
          maxMessageBurst: 3_000,
          messageRefillPerSec: 3_000,
          maxByteBurst: 4_000_000,
          byteRefillPerSec: 4_000_000,
        }),
      })
    );
    await new Promise<void>((resolve) => {
      httpServer!.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Invalid test server address");
    }
    port = addr.port;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const p of providers) {
      try {
        p.destroy();
      } catch {
        // ignore
      }
    }
    providers.length = 0;
    for (const ws of wsClients) {
      try {
        ws.destroy();
      } catch {
        // ignore
      }
    }
    wsClients.length = 0;
    if (syncServer) {
      await syncServer.destroy();
      syncServer = undefined;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = undefined;
    }
    syncRegistry.resetAll();
  });

  async function connectGuest(roomId: string, guestId: string) {
    const cookie = `${GUEST_COOKIE_NAME}=${signGuestCookie(guestId)}`;
    const ws = new HocuspocusProviderWebsocket({
      url: `ws://127.0.0.1:${port}/sync`,
      WebSocketPolyfill: createCookieWebSocket(cookie) as unknown as typeof WebSocket,
    });
    wsClients.push(ws);
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      websocketProvider: ws,
      name: roomId,
      document: doc,
    });
    providers.push(provider);
    provider.attach();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Sync timeout")), 10_000);
      if (provider.isSynced) {
        clearTimeout(timer);
        resolve();
        return;
      }
      const onSync = () => {
        if (provider.isSynced) {
          clearTimeout(timer);
          provider.off("synced", onSync);
          resolve();
        }
      };
      provider.on("synced", onSync);
    });
    return { ws, provider, doc };
  }

  it("recovers editor writes made during and after backpressure via SyncStep1 while keeping viewer strictly read-only", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "bp-owner",
      displayName: "BP Owner",
      email: "bp-owner@example.com",
    });
    const room = await roomRepo.createRoom({
      ownerId: owner.id,
      title: "Backpressure Recovery Room",
      language: "python",
      type: "practice",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: owner.id,
      displayName: owner.displayName,
      role: "owner",
    });

    const editorA = await guestRepo.createGuest("Editor A", room.id);
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: editorA.id,
      displayName: "Editor A",
      role: "editor",
      isGuest: true,
    });

    const editorB = await guestRepo.createGuest("Editor B", room.id);
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: editorB.id,
      displayName: "Editor B",
      role: "editor",
      isGuest: true,
    });

    const viewer = await guestRepo.createGuest("Viewer V", room.id);
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: viewer.id,
      displayName: "Viewer V",
      role: "viewer",
      isGuest: true,
    });

    const clientA = await connectGuest(room.id, editorA.id);
    const clientB = await connectGuest(room.id, editorB.id);
    const clientV = await connectGuest(room.id, viewer.id);

    // Pause batched insertMany so pending queue saturates deterministically
    let releaseDb!: () => void;
    const dbBarrier = new Promise<void>((resolve) => {
      releaseDb = resolve;
    });
    let pauseDb = true;
    const origInsertMany = DocUpdateModel.insertMany.bind(DocUpdateModel);
    const insertManySpy = vi
      .spyOn(DocUpdateModel, "insertMany")
      .mockImplementation(
        async (...args: Parameters<typeof DocUpdateModel.insertMany>) => {
          if (pauseDb) {
            await dbBarrier;
          }
          return origInsertMany(...args);
        }
      );

    try {
      // Viewer must be strictly read-only BEFORE backpressure
      const findMemberConn = (memberId: string) =>
        syncRegistry.getRoomConnectionCount(room.id) > 0
          ? Array.from(
              (
                syncRegistry as unknown as {
                  activeConnections: Map<
                    string,
                    { memberId: string; connection: { readOnly: boolean } }
                  >;
                }
              ).activeConnections.values()
            ).find((c) => c.memberId === memberId)
          : undefined;

      expect(findMemberConn(viewer.id)?.connection.readOnly).toBe(true);
      expect(findMemberConn(editorB.id)?.connection.readOnly).toBe(false);

      // Drive room into transient persistence backpressure via Editor A
      const textA = clientA.doc.getText("monaco");
      for (let i = 0; i < MAX_PENDING_UPDATES_PER_ROOM; i++) {
        textA.insert(textA.length, "a");
        clientA.provider.flushPendingUpdates();
      }

      await vi.waitFor(
        () => {
          expect(syncRegistry.isRoomBackpressured(room.id)).toBe(true);
        },
        { timeout: 10_000 }
      );

      // Both editor and viewer are read-only while backpressure is active
      expect(findMemberConn(editorB.id)?.connection.readOnly).toBe(true);
      expect(findMemberConn(viewer.id)?.connection.readOnly).toBe(true);

      const serverDoc = getActiveLoadedDocuments().get(room.id)!;

      // Editor B writes DURING backpressure; Viewer attempts illegal write DURING backpressure
      clientB.doc.getText("monaco").insert(0, "DURING_BP_EDIT_");
      clientB.provider.flushPendingUpdates();
      clientV.doc.getText("monaco").insert(0, "ILLEGAL_VIEWER_DURING_");
      clientV.provider.flushPendingUpdates();

      await new Promise((r) => setTimeout(r, 250));
      expect(serverDoc.getText("monaco").toString()).not.toContain("DURING_BP_EDIT_");
      expect(serverDoc.getText("monaco").toString()).not.toContain(
        "ILLEGAL_VIEWER_DURING_"
      );

      // Release DB barrier so batched insertMany drains and SyncStep1 resync fires
      pauseDb = false;
      releaseDb();

      await vi.waitFor(
        () => {
          expect(syncRegistry.isRoomBackpressured(room.id)).toBe(false);
        },
        { timeout: 10_000 }
      );

      // Editor B must automatically recover its DURING_BP_EDIT_ via SyncStep1 -> SyncStep2
      await vi.waitFor(
        () => {
          expect(serverDoc.getText("monaco").toString()).toContain("DURING_BP_EDIT_");
          expect(clientA.doc.getText("monaco").toString()).toContain("DURING_BP_EDIT_");
        },
        { timeout: 10_000 }
      );

      // Editor B writes AFTER backpressure clears
      clientB.doc
        .getText("monaco")
        .insert(clientB.doc.getText("monaco").length, "_AFTER_BP_EDIT");
      clientB.provider.flushPendingUpdates();

      // Viewer must STAY strictly read-only AFTER backpressure clears
      expect(findMemberConn(viewer.id)?.connection.readOnly).toBe(true);
      clientV.doc.getText("monaco").insert(0, "ILLEGAL_VIEWER_AFTER_");
      clientV.provider.flushPendingUpdates();

      await vi.waitFor(
        () => {
          const s = serverDoc.getText("monaco").toString();
          expect(s).toContain("DURING_BP_EDIT_");
          expect(s).toContain("_AFTER_BP_EDIT");
          expect(clientA.doc.getText("monaco").toString()).toBe(s);
          expect(clientB.doc.getText("monaco").toString()).toBe(s);
          expect(s).not.toContain("ILLEGAL_VIEWER_DURING_");
          expect(s).not.toContain("ILLEGAL_VIEWER_AFTER_");
        },
        { timeout: 10_000 }
      );

      // Confirm batched insertMany was actually used and MongoDB matches server state
      expect(insertManySpy.mock.calls.length).toBeGreaterThan(0);
      await flushRoom(room.id, true);
      const persistedText = await reconstructPersistedText(room.id);
      expect(persistedText).toBe(serverDoc.getText("monaco").toString());
      expect(persistedText).toContain("DURING_BP_EDIT_");
      expect(persistedText).toContain("_AFTER_BP_EDIT");
      expect(persistedText).not.toContain("ILLEGAL_VIEWER_");
    } finally {
      pauseDb = false;
      releaseDb();
      insertManySpy.mockRestore();
    }
  }, 15_000);

  it("re-throws non-11000 MongoBulkWriteError and reconciles matching code 11000 duplicate-key errors", async () => {
    const roomId = "507f1f77bcf86cd799439099";
    const doc = new Y.Doc();
    let captured!: Uint8Array;
    doc.on("update", (u: Uint8Array) => {
      captured = u;
    });
    doc.getText("monaco").insert(0, "bulk_err_test");

    try {
      // 1. Simulate concurrent winner inserting seq=1 between existing find() and insertMany()
      const dupErr = Object.assign(new Error("E11000 duplicate key"), {
        name: "MongoBulkWriteError",
        writeErrors: [{ code: 11000, index: 0 }],
      });
      const dupSpy = vi
        .spyOn(DocUpdateModel, "insertMany")
        .mockImplementationOnce(async () => {
          await DocUpdateModel.create({
            roomId,
            seq: 1,
            authorId: "author-1",
            update: Buffer.from(captured),
            size: captured.byteLength,
            ts: new Date(),
          });
          throw dupErr;
        });
      queueUpdate(roomId, "author-1", captured, doc);
      await expect(flushRoom(roomId)).resolves.toBeUndefined();
      expect(dupSpy).toHaveBeenCalledTimes(1);
      dupSpy.mockRestore();

      // 2. Non-11000 bulk write error MUST be re-thrown (never dropped)
      const fatalBulkErr = Object.assign(new Error("Write concern failure"), {
        name: "MongoBulkWriteError",
        writeErrors: [
          { code: 11000, index: 0 },
          { code: 64, index: 1 },
        ],
      });
      const fatalSpy = vi
        .spyOn(DocUpdateModel, "insertMany")
        .mockRejectedValueOnce(fatalBulkErr);
      queueUpdate(roomId, "author-1", captured, doc);
      await expect(flushRoom(roomId)).rejects.toThrow("Write concern failure");
      expect(fatalSpy).toHaveBeenCalledTimes(1);
      fatalSpy.mockRestore();
    } finally {
      abortRoomPersistence(roomId);
    }
  });
});
