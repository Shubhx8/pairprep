import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createServer, type Server as HttpServer } from "node:http";
import crypto from "node:crypto";
import mongoose from "mongoose";
import * as Y from "yjs";
import WebSocket from "ws";
import request from "supertest";
import type session from "express-session";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { SYSTEM_ACTOR_ID } from "@pairprep/shared/authorship";
import app from "../../index.js";
import {
  attachSyncServer,
  clearRoomClientCache,
  createSyncServer,
  type SyncServerInstance,
} from "../../sync/hocuspocus.js";
import { extractYjsSyncUpdate } from "../../sync/yjsFrameInspector.js";
import { syncRegistry } from "../../sync/syncRegistry.js";
import { resetPersistenceState } from "../../sync/persistence.js";
import { clientMapRepo } from "../../repos/clientMapRepo.js";
import { ClientMapModel } from "../../models/client_map.js";
import { UserModel } from "../../models/users.js";
import { GuestModel } from "../../models/guests.js";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { DocSnapshotModel } from "../../models/doc_snapshots.js";
import { SESSION_COOKIE_NAME, getSessionStore } from "../../middleware/session.js";
import { config } from "../../config.js";

function encodeVarUint(value: number): Uint8Array {
  const bytes: number[] = [];
  let v = value;
  while (v > 0x7f) {
    bytes.push(0x80 | (v & 0x7f));
    v = Math.floor(v / 128);
  }
  bytes.push(v & 0x7f);
  return Uint8Array.from(bytes);
}

function encodeVarUint8Array(data: Uint8Array): Uint8Array {
  const len = encodeVarUint(data.byteLength);
  const out = new Uint8Array(len.byteLength + data.byteLength);
  out.set(len, 0);
  out.set(data, len.byteLength);
  return out;
}

function encodeVarString(str: string): Uint8Array {
  return encodeVarUint8Array(new TextEncoder().encode(str));
}

function buildHocuspocusSyncFrame(
  roomId: string,
  syncSubType: 1 | 2,
  yUpdate: Uint8Array
): Uint8Array {
  const docPart = encodeVarString(roomId);
  const msgType = encodeVarUint(0); // Sync
  const subType = encodeVarUint(syncSubType);
  const payload = encodeVarUint8Array(yUpdate);
  const out = new Uint8Array(
    docPart.byteLength + msgType.byteLength + subType.byteLength + payload.byteLength
  );
  let off = 0;
  out.set(docPart, off);
  off += docPart.byteLength;
  out.set(msgType, off);
  off += msgType.byteLength;
  out.set(subType, off);
  off += subType.byteLength;
  out.set(payload, off);
  return out;
}

function signCookieValue(val: string, secret: string): string {
  const hmac = crypto
    .createHmac("sha256", secret)
    .update(val)
    .digest("base64")
    .replace(/=+$/, "");
  return `s:${val}.${hmac}`;
}

async function createSessionCookie(userId: string): Promise<string> {
  const sid = `sid_${crypto.randomBytes(12).toString("hex")}`;
  const store = getSessionStore();
  if (!store) {
    throw new Error("Session store not initialized");
  }
  await new Promise<void>((resolve, reject) => {
    store.set(
      sid,
      {
        cookie: {
          originalMaxAge: 86400000,
          expires: new Date(Date.now() + 86400000),
          httpOnly: true,
          path: "/",
        },
        passport: { user: userId },
      } as unknown as session.SessionData,
      (err) => (err ? reject(err) : resolve())
    );
  });
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    signCookieValue(sid, config.SESSION_SECRET!)
  )}`;
}

describe("T23 ATTR-1 client_map Anti-Forgery & Authorship API Security", () => {
  let httpServer: HttpServer | null = null;
  let syncServer: SyncServerInstance | null = null;
  const providers: HocuspocusProvider[] = [];
  const wsProviders: HocuspocusProviderWebsocket[] = [];
  let originalUri: string | undefined;

  beforeEach(async () => {
    resetPersistenceState();
    syncRegistry.resetAll();
    originalUri = config.MONGODB_URI;
    const testDb = `pairprep_t23_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const testUri = `mongodb://127.0.0.1:27017/${testDb}`;
    (config as { MONGODB_URI?: string }).MONGODB_URI = testUri;

    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(testUri);
    await ClientMapModel.init();
  });

  afterEach(async () => {
    for (const p of providers) {
      try {
        p.destroy();
      } catch {
        // ignore
      }
    }
    providers.length = 0;
    for (const ws of wsProviders) {
      try {
        ws.destroy();
      } catch {
        // ignore
      }
    }
    wsProviders.length = 0;
    await new Promise((r) => setTimeout(r, 80));
    if (syncServer) {
      await syncServer.destroy();
      syncServer = null;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = null;
    }
    resetPersistenceState();
    syncRegistry.resetAll();
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      await mongoose.connection.db.dropDatabase();
    }
    await mongoose.disconnect();
    (config as { MONGODB_URI?: string }).MONGODB_URI = originalUri;
  });

  it("yjsFrameInspector extracts SyncStep2 and Update frames safely and rejects truncated bytes", () => {
    const doc = new Y.Doc();
    doc.getText("code").insert(0, "abc");
    const update = Y.encodeStateAsUpdate(doc);
    doc.destroy();

    const step2 = buildHocuspocusSyncFrame("room-1", 1, update);
    const upd = buildHocuspocusSyncFrame("room-1", 2, update);

    const parsedStep2 = extractYjsSyncUpdate(step2);
    expect(parsedStep2.kind).toBe("sync_step2");
    if (parsedStep2.kind === "sync_step2") {
      expect(parsedStep2.yUpdate).toEqual(update);
    }

    const parsedUpd = extractYjsSyncUpdate(upd);
    expect(parsedUpd.kind).toBe("update");

    expect(extractYjsSyncUpdate(new Uint8Array([]))).toEqual({ kind: "invalid" });
    expect(extractYjsSyncUpdate(new Uint8Array([10, 1, 2]))).toEqual({
      kind: "invalid",
    });
  });

  it("rejects forged Update and SyncStep2 frames advancing another author's clientId (incl. SYSTEM_ACTOR_ID)", async () => {
    const userA = await UserModel.create({
      provider: "google",
      providerId: `g_a_${Date.now()}`,
      email: "alice.t23@pairprep.com",
      displayName: "Alice",
      role: "user",
    });
    const userB = await UserModel.create({
      provider: "google",
      providerId: `g_b_${Date.now()}`,
      email: "bob.t23@pairprep.com",
      displayName: "Bob",
      role: "user",
    });
    const room = await RoomModel.create({
      slug: `t23-forge-${Date.now()}`,
      title: "Forgery Room",
      ownerId: userA.id,
      type: "practice",
      language: "python",
      status: "open",
    });
    clearRoomClientCache(room.id);
    await RoomMemberModel.create([
      {
        roomId: room.id,
        memberId: userA.id,
        displayName: "Alice",
        role: "owner",
        isGuest: false,
      },
      {
        roomId: room.id,
        memberId: userB.id,
        displayName: "Bob",
        role: "editor",
        isGuest: false,
      },
    ]);

    // Pre-register a server starter clientId owned by SYSTEM_ACTOR_ID
    const systemDoc = new Y.Doc();
    systemDoc.clientID = 777777;
    systemDoc.getText("code").insert(0, "def starter():\n  pass\n");
    await clientMapRepo.registerClient(room.id, systemDoc.clientID, SYSTEM_ACTOR_ID);
    await DocSnapshotModel.create({
      roomId: room.id,
      seq: 0,
      state: Buffer.from(Y.encodeStateAsUpdate(systemDoc)),
      text: "def starter():\n  pass\n",
    });

    const cookieA = await createSessionCookie(userA.id);
    const cookieB = await createSessionCookie(userB.id);

    httpServer = createServer();
    syncServer = createSyncServer({ requireAuth: true });
    attachSyncServer(httpServer, syncServer);
    await new Promise<void>((resolve) => httpServer!.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as { port: number }).port;

    // Alice connects and types with clientID 111111
    const docA = new Y.Doc();
    docA.clientID = 111111;
    class AliceWS extends WebSocket {
      constructor(url: string) {
        super(url, {
          headers: { origin: "http://localhost:3000", cookie: cookieA },
        });
      }
    }
    const aliceWs = new HocuspocusProviderWebsocket({
      url: `ws://127.0.0.1:${port}/sync`,
      WebSocketPolyfill: AliceWS as unknown as typeof WebSocket,
    });
    wsProviders.push(aliceWs);
    const providerA = new HocuspocusProvider({
      websocketProvider: aliceWs,
      name: room.id,
      document: docA,
    });
    providers.push(providerA);
    await new Promise<void>((resolve, reject) => {
      if (providerA.isSynced) return resolve();
      const timer = setTimeout(() => reject(new Error("providerA sync timeout")), 4000);
      providerA.on("synced", () => {
        clearTimeout(timer);
        resolve();
      });
      providerA.on("authenticationFailed", (ev: unknown) => {
        clearTimeout(timer);
        reject(new Error(`providerA auth failed: ${JSON.stringify(ev)}`));
      });
      providerA.attach();
    });
    docA.getText("code").insert(docA.getText("code").length, "alice_real\n");
    await new Promise((r) => setTimeout(r, 150));

    // Verify Alice's clientID is mapped to Alice
    const aliceRow = await clientMapRepo.findByClient(room.id, 111111);
    expect(aliceRow?.actorId).toBe(userA.id);

    // Helper: Bob connects as a real authenticated editor via HocuspocusProvider,
    // waits until synced, then injects a forged Yjs frame advancing `targetClientId`
    const sendForgedFrame = async (
      targetDoc: Y.Doc,
      syncSubType: 1 | 2,
      forgedText: string
    ) => {
      const cloned = new Y.Doc();
      Y.applyUpdate(cloned, Y.encodeStateAsUpdate(targetDoc));
      cloned.clientID = targetDoc.clientID;
      let forgedUpdate: Uint8Array | null = null;
      cloned.on("update", (u: Uint8Array) => {
        forgedUpdate = u;
      });
      cloned.getText("code").insert(cloned.getText("code").length, forgedText);
      const frame = buildHocuspocusSyncFrame(room.id, syncSubType, forgedUpdate!);

      class BobWS extends WebSocket {
        constructor(url: string) {
          super(url, {
            headers: { origin: "http://localhost:3000", cookie: cookieB },
          });
        }
      }
      const bobWs = new HocuspocusProviderWebsocket({
        url: `ws://127.0.0.1:${port}/sync`,
        WebSocketPolyfill: BobWS as unknown as typeof WebSocket,
      });
      wsProviders.push(bobWs);
      const bobDoc = new Y.Doc();
      const bobProvider = new HocuspocusProvider({
        websocketProvider: bobWs,
        name: room.id,
        document: bobDoc,
      });
      providers.push(bobProvider);

      const closeResult = await new Promise<{ code: number; reason: string }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`forged frame ${syncSubType} close timeout`)),
            4000
          );
          bobProvider.on(
            "close",
            (ev: { event?: { code?: number; reason?: string } }) => {
              clearTimeout(timer);
              resolve({
                code: ev.event?.code ?? 0,
                reason: ev.event?.reason ?? "",
              });
            }
          );
          bobProvider.on("synced", () => {
            const rawSock = (bobWs as unknown as { webSocket?: WebSocket }).webSocket;
            if (!rawSock) {
              clearTimeout(timer);
              reject(new Error("Bob WebSocket not exposed"));
              return;
            }
            rawSock.send(frame);
          });
          bobProvider.attach();
        }
      );

      bobProvider.destroy();
      bobWs.destroy();
      bobDoc.destroy();
      cloned.destroy();
      return closeResult;
    };

    // Attack 1: Bob sends forged Update (syncSubType=2) claiming Alice's clientID 111111
    const res1 = await sendForgedFrame(docA, 2, "FORGED_AS_ALICE");
    expect(res1.code).toBe(4003);
    expect(res1.reason).toContain("authorship_client_id_conflict");

    // Attack 2: Bob sends forged SyncStep2 (syncSubType=1) claiming SYSTEM_ACTOR_ID 777777
    const res2 = await sendForgedFrame(systemDoc, 1, "FORGED_AS_SYSTEM");
    expect(res2.code).toBe(4003);
    expect(res2.reason).toContain("authorship_client_id_conflict");

    await new Promise((r) => setTimeout(r, 150));

    // Neither forged edit entered Alice's document, and client_map is untouched
    expect(docA.getText("code").toString()).toContain("alice_real");
    expect(docA.getText("code").toString()).not.toContain("FORGED_AS_ALICE");
    expect(docA.getText("code").toString()).not.toContain("FORGED_AS_SYSTEM");
    expect((await clientMapRepo.findByClient(room.id, 111111))?.actorId).toBe(userA.id);
    expect((await clientMapRepo.findByClient(room.id, 777777))?.actorId).toBe(
      SYSTEM_ACTOR_ID
    );

    systemDoc.destroy();
    docA.destroy();
  }, 15_000);

  it("GET /api/v1/rooms/:slug/authorship enforces auth, includes SYSTEM_ACTOR_ID only in clientMap, disambiguates duplicate guests, and hides emails", async () => {
    const owner = await UserModel.create({
      provider: "google",
      providerId: `g_own_${Date.now()}`,
      email: "secret.owner@pairprep.com",
      displayName: "Owner User",
      role: "user",
    });
    const outsider = await UserModel.create({
      provider: "google",
      providerId: `g_out_${Date.now()}`,
      email: "outsider@pairprep.com",
      displayName: "Outsider",
      role: "user",
    });
    const room = await RoomModel.create({
      slug: `t23-api-${Date.now()}`,
      title: "API Test Room",
      ownerId: owner.id,
      type: "practice",
      language: "python",
      status: "open",
    });
    const guest1 = await GuestModel.create({ displayName: "Sam", roomId: room.id });
    const guest2 = await GuestModel.create({ displayName: "Sam", roomId: room.id });

    await RoomMemberModel.create([
      {
        roomId: room.id,
        memberId: owner.id,
        displayName: "Owner User",
        role: "owner",
        isGuest: false,
      },
      {
        roomId: room.id,
        memberId: guest1.id,
        displayName: "Sam",
        role: "editor",
        isGuest: true,
      },
      {
        roomId: room.id,
        memberId: guest2.id,
        displayName: "Sam",
        role: "editor",
        isGuest: true,
      },
    ]);

    // Same owner across 2 tabs (clientIds 101, 202), system starter (303), 2 guests named "Sam" (404, 505)
    await clientMapRepo.registerClient(room.id, 101, owner.id);
    await clientMapRepo.registerClient(room.id, 202, owner.id);
    await clientMapRepo.registerClient(room.id, 303, SYSTEM_ACTOR_ID);
    await clientMapRepo.registerClient(room.id, 404, guest1.id);
    await clientMapRepo.registerClient(room.id, 505, guest2.id);

    // 401 unauthenticated
    const anonRes = await request(app).get(`/api/v1/rooms/${room.slug}/authorship`);
    expect(anonRes.status).toBe(401);

    // 403 outsider non-member
    const outsiderCookie = await createSessionCookie(outsider.id);
    const outRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/authorship`)
      .set("Cookie", outsiderCookie);
    expect(outRes.status).toBe(403);

    // 404 deleted/non-existent room
    const notFoundRes = await request(app)
      .get("/api/v1/rooms/does-not-exist-xyz/authorship")
      .set("Cookie", outsiderCookie);
    expect(notFoundRes.status).toBe(404);

    // 200 authorized member
    const ownerCookie = await createSessionCookie(owner.id);
    const okRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/authorship`)
      .set("Cookie", ownerCookie);
    expect(okRes.status).toBe(200);
    expect(okRes.headers["cache-control"]).toBe("no-store");

    // clientMap includes SYSTEM_ACTOR_ID + both owner tabs + both guests
    expect(okRes.body.clientMap).toEqual({
      "101": owner.id,
      "202": owner.id,
      "303": SYSTEM_ACTOR_ID,
      "404": guest1.id,
      "505": guest2.id,
    });

    // authors[] omits SYSTEM_ACTOR_ID, collapses owner's 2 tabs into 1 author, separates 2 "Sam" guests
    const authors = okRes.body.authors as Array<{
      actorId: string;
      displayName: string;
      labelSuffix?: string;
      color: string;
      initial: string;
    }>;
    expect(authors.find((a) => a.actorId === SYSTEM_ACTOR_ID)).toBeUndefined();
    expect(authors.filter((a) => a.actorId === owner.id)).toHaveLength(1);
    const sams = authors.filter((a) => a.displayName === "Sam");
    expect(sams).toHaveLength(2);
    expect(sams.map((s) => s.labelSuffix).sort()).toEqual(["#1", "#2"]);

    // Never leak emails
    expect(JSON.stringify(okRes.body)).not.toContain("secret.owner@pairprep.com");
  });
});
