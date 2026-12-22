/* global __ENV, console */
// k6 Goja compatibility: install crypto.getRandomValues BEFORE Yjs/lib0 load
import k6Crypto from "k6/crypto";

if (typeof globalThis.crypto !== "object" || globalThis.crypto === null) {
  globalThis.crypto = {};
}
if (typeof globalThis.crypto.getRandomValues !== "function") {
  globalThis.crypto.getRandomValues = function getRandomValues(typedArray) {
    const bytes = new Uint8Array(k6Crypto.randomBytes(typedArray.byteLength));
    const view = new Uint8Array(
      typedArray.buffer,
      typedArray.byteOffset,
      typedArray.byteLength
    );
    view.set(bytes);
    return typedArray;
  };
}

import http from "k6/http";
import ws from "k6/ws";
import exec from "k6/execution";
import { check } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

/**
 * Task 17 — Authentic Hocuspocus v3 + Yjs WebSocket Smoke Load Test (k6)
 *
 * Usage (via Docker grafana/k6:0.55.0 — zero npm dependencies):
 *   docker run --rm -i \
 *     -e BASE_URL="https://pairprep-live.eastasia.cloudapp.azure.com" \
 *     -e PAIRPREP_COOKIE_A="pairprep.sid=..." \
 *     -e PAIRPREP_COOKIE_B="pairprep.sid=..." \
 *     -e ROOM_COUNT="10" \
 *     -e DURATION_SEC="300" \
 *     -e TYPE_INTERVAL_MS="1000" \
 *     -v "${PWD}/scripts/load:/scripts" \
 *     grafana/k6:0.55.0 run /scripts/k6-phase1-smoke.js
 *
 * Optional pre-created rooms (avoids hitting roomCreationLimiter 10/hr):
 *   -e PAIRPREP_ROOMS='[{"roomId":"<24-hex>","slug":"<slug>","ownerCookie":"pairprep.sid=..."}]'
 */

const BASE_URL = (__ENV.BASE_URL || "http://host.docker.internal:3001").replace(
  /\/+$/,
  ""
);
const ORIGIN = (__ENV.ORIGIN || BASE_URL).replace(/\/+$/, "");
const WS_URL = BASE_URL.replace(/^http/, "ws") + "/sync";
const COOKIE_A = __ENV.PAIRPREP_COOKIE_A || "";
const COOKIE_B = __ENV.PAIRPREP_COOKIE_B || "";
const ROOM_COUNT = Math.max(1, parseInt(__ENV.ROOM_COUNT || "10", 10));
const DURATION_SEC = Math.max(15, parseInt(__ENV.DURATION_SEC || "300", 10));
const WARMUP_MS = Math.max(1000, parseInt(__ENV.WARMUP_MS || "5000", 10));
const TYPE_INTERVAL_MS = Math.max(250, parseInt(__ENV.TYPE_INTERVAL_MS || "1000", 10));
const MIN_DELIVERY_RATIO = parseFloat(__ENV.MIN_DELIVERY_RATIO || "0.95");
const HOCUSPOCUS_PROVIDER_VERSION = "4.7.1";

const MsgType = {
  Sync: 0,
  Awareness: 1,
  Auth: 2,
  Stateless: 5,
  CLOSE: 7,
  SyncStatus: 8,
};

const AuthMsgType = {
  Token: 0,
  PermissionDenied: 1,
  Authenticated: 2,
};

const syncLatencyMs = new Trend("pairprep_sync_latency_ms", true);
const wsRttMs = new Trend("pairprep_ws_rtt_ms", true);
const syncErrorRate = new Rate("pairprep_sync_errors");
const sentUpdates = new Counter("pairprep_sent_updates");
const receivedUpdates = new Counter("pairprep_received_updates");
const authFailures = new Counter("pairprep_auth_failures");

export const options = {
  setupTimeout: "120s",
  teardownTimeout: "120s",
  scenarios: {
    smoke_ws: {
      executor: "per-vu-iterations",
      vus: ROOM_COUNT * 2,
      iterations: 1,
      maxDuration: `${DURATION_SEC + WARMUP_MS / 1000 + 45}s`,
    },
  },
  thresholds: {
    pairprep_sync_errors: ["rate<0.01"],
    pairprep_auth_failures: ["count==0"],
  },
};

function toExactArrayBuffer(u8) {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

function makeUuid() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function encodeAuthMessage(documentName, token = "") {
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, documentName);
  encoding.writeVarUint(enc, MsgType.Auth);
  encoding.writeVarUint(enc, AuthMsgType.Token);
  encoding.writeVarString(enc, token);
  encoding.writeVarString(enc, HOCUSPOCUS_PROVIDER_VERSION);
  return toExactArrayBuffer(encoding.toUint8Array(enc));
}

function encodeSyncStep1(documentName, doc) {
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, documentName);
  encoding.writeVarUint(enc, MsgType.Sync);
  syncProtocol.writeSyncStep1(enc, doc);
  return toExactArrayBuffer(encoding.toUint8Array(enc));
}

function encodeDocUpdate(documentName, updateU8) {
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, documentName);
  encoding.writeVarUint(enc, MsgType.Sync);
  syncProtocol.writeUpdate(enc, updateU8);
  return toExactArrayBuffer(encoding.toUint8Array(enc));
}

function encodeStateless(documentName, payloadStr) {
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, documentName);
  encoding.writeVarUint(enc, MsgType.Stateless);
  encoding.writeVarString(enc, payloadStr);
  return toExactArrayBuffer(encoding.toUint8Array(enc));
}

function extractSetCookiePair(resp, cookieName) {
  const rawCookies = resp.cookies && resp.cookies[cookieName];
  if (rawCookies && rawCookies.length > 0) {
    return `${cookieName}=${rawCookies[0].value}`;
  }
  const setCookieHeader = resp.headers["Set-Cookie"] || resp.headers["set-cookie"] || "";
  const values = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const val of values) {
    const match = String(val).match(new RegExp(`${cookieName}=([^;]+)`));
    if (match) return `${cookieName}=${match[1]}`;
  }
  return "";
}

function apiHeaders(cookieHeader, includeIdempotency = false) {
  const headers = {
    "Content-Type": "application/json",
    Origin: ORIGIN,
    "X-Requested-With": "pairprep",
  };
  if (cookieHeader) {
    headers["Cookie"] = cookieHeader;
  }
  if (includeIdempotency) {
    headers["Idempotency-Key"] = makeUuid();
  }
  return headers;
}

export function setup() {
  const rooms = [];
  let createdByScript = false;

  if (__ENV.PAIRPREP_ROOMS) {
    const parsed = JSON.parse(__ENV.PAIRPREP_ROOMS);
    if (!Array.isArray(parsed) || parsed.length < ROOM_COUNT) {
      throw new Error(
        `PAIRPREP_ROOMS must contain at least ${ROOM_COUNT} entries (got ${parsed?.length})`
      );
    }
    for (let i = 0; i < ROOM_COUNT; i++) {
      rooms.push({
        roomId: parsed[i].roomId,
        slug: parsed[i].slug,
        ownerCookie: parsed[i].ownerCookie,
        guestCookie: "",
      });
    }
  } else {
    if (!COOKIE_A) {
      throw new Error(
        "Missing PAIRPREP_COOKIE_A (or PAIRPREP_ROOMS) environment variable."
      );
    }
    createdByScript = true;
    for (let i = 0; i < ROOM_COUNT; i++) {
      const ownerCookie =
        COOKIE_B && i >= Math.ceil(ROOM_COUNT / 2) ? COOKIE_B : COOKIE_A;
      const createRes = http.post(
        `${BASE_URL}/api/v1/rooms`,
        JSON.stringify({
          title: `k6-smoke-${String(i + 1).padStart(2, "0")}`,
          language: "python",
        }),
        {
          headers: apiHeaders(ownerCookie, true),
          jar: new http.CookieJar(),
        }
      );
      if (createRes.status !== 201) {
        throw new Error(
          `Room create ${i + 1}/${ROOM_COUNT} failed: HTTP ${createRes.status} ${createRes.body}`
        );
      }
      const created = createRes.json();
      rooms.push({
        roomId: created.room.id,
        slug: created.room.slug,
        ownerCookie,
        guestCookie: "",
      });
    }
  }

  // Join one isolated guest per room using a fresh CookieJar so guest sessions never collide
  for (let i = 0; i < rooms.length; i++) {
    const room = rooms[i];
    const guestJar = new http.CookieJar();
    const joinRes = http.post(
      `${BASE_URL}/api/v1/rooms/${room.slug}/join`,
      JSON.stringify({ displayName: `k6-guest-${i + 1}` }),
      {
        headers: apiHeaders("", false),
        jar: guestJar,
      }
    );
    if (joinRes.status !== 200) {
      throw new Error(
        `Guest join ${i + 1}/${rooms.length} failed for ${room.slug}: HTTP ${joinRes.status} ${joinRes.body}`
      );
    }
    const guestCookie =
      extractSetCookiePair(joinRes, "pairprep.guest") ||
      extractSetCookiePair(joinRes, "pairprep.sid");
    if (!guestCookie) {
      throw new Error(`No guest cookie returned for room ${room.slug}`);
    }
    room.guestCookie = guestCookie;
  }

  return { rooms, createdByScript };
}

export default function (data) {
  const vuIdx = exec.vu.idInTest - 1;
  const roomIdx = vuIdx % data.rooms.length;
  const isOwner = vuIdx < data.rooms.length;
  const room = data.rooms[roomIdx];
  const cookieHeader = isOwner ? room.ownerCookie : room.guestCookie;
  const roleTag = isOwner ? "O" : "G";
  const peerTag = isOwner ? "G" : "O";

  const ydoc = new Y.Doc();
  const ytext = ydoc.getText("code");
  const seenMarkers = new Set();
  const pendingPings = new Map();

  let authenticated = false;
  let initialSyncDone = false;
  let warmupOver = false;
  let seq = 0;
  let pingSeq = 0;
  let localErrors = 0;

  const myTagPrefix = `M:${roomIdx}:${roleTag}:`;

  // Capture live Yjs text deltas strictly AFTER initial SyncStep2 catch-up
  ytext.observe((event, tr) => {
    if (!tr.local && initialSyncDone) {
      const textNow = ytext.toString();
      const re = /\[M:(\d+):([OG]):(\d+):(\d+)\]/g;
      let match;
      while ((match = re.exec(textNow)) !== null) {
        const marker = match[0];
        if (seenMarkers.has(marker)) continue;
        seenMarkers.add(marker);
        const matchRoom = parseInt(match[1], 10);
        const matchRole = match[2];
        const sentAt = parseInt(match[4], 10);
        if (matchRoom === roomIdx && matchRole === peerTag && Number.isFinite(sentAt)) {
          const latency = Date.now() - sentAt;
          if (latency >= 0 && latency < 60_000) {
            syncLatencyMs.add(latency);
            receivedUpdates.add(1);
          }
        }
      }
    }
  });

  const wsRes = ws.connect(
    WS_URL,
    {
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader,
      },
    },
    (socket) => {
      const sendDocUpdate = () => {
        if (!authenticated || !initialSyncDone || !warmupOver) return;
        seq += 1;
        const sentAt = Date.now();
        const marker = `[${myTagPrefix}${seq}:${sentAt}]\n`;
        seenMarkers.add(marker.trim());

        let capturedUpdate = null;
        const onUpdate = (u) => {
          capturedUpdate = u;
        };
        ydoc.once("update", onUpdate);
        ydoc.transact(() => {
          // Insert at end while keeping payload small
          ytext.insert(ytext.length, marker);
        }, "k6-local");
        ydoc.off("update", onUpdate);

        if (capturedUpdate) {
          socket.sendBinary(encodeDocUpdate(room.roomId, capturedUpdate));
          sentUpdates.add(1);
        }
      };

      const sendPing = () => {
        if (!authenticated) return;
        pingSeq += 1;
        const nonce = `${roomIdx}-${roleTag}-${pingSeq}`;
        const sentAt = Date.now();
        pendingPings.set(nonce, sentAt);
        socket.sendBinary(
          encodeStateless(
            room.roomId,
            JSON.stringify({ type: "latency_ping", nonce, sentAt })
          )
        );
      };

      socket.on("open", () => {
        socket.sendBinary(encodeAuthMessage(room.roomId, ""));
      });

      socket.on("binaryMessage", (raw) => {
        try {
          const u8 = new Uint8Array(raw);
          const dec = decoding.createDecoder(u8);
          const docName = decoding.readVarString(dec);
          if (docName !== room.roomId) return;

          const msgType = decoding.readVarUint(dec);
          if (msgType === MsgType.Auth) {
            const authType = decoding.readVarUint(dec);
            if (authType === AuthMsgType.Authenticated) {
              const scope = decoding.readVarString(dec);
              if (scope !== "read-write") {
                localErrors += 1;
                authFailures.add(1);
                syncErrorRate.add(1);
                socket.close();
                return;
              }
              authenticated = true;
              socket.sendBinary(encodeSyncStep1(room.roomId, ydoc));
            } else if (authType === AuthMsgType.PermissionDenied) {
              localErrors += 1;
              authFailures.add(1);
              syncErrorRate.add(1);
              socket.close();
            }
          } else if (msgType === MsgType.Sync) {
            const enc = encoding.createEncoder();
            encoding.writeVarString(enc, room.roomId);
            encoding.writeVarUint(enc, MsgType.Sync);
            const headerLen = encoding.length(enc);
            const syncMsgType = syncProtocol.readSyncMessage(dec, enc, ydoc, "k6-remote");
            if (encoding.length(enc) > headerLen) {
              socket.sendBinary(toExactArrayBuffer(encoding.toUint8Array(enc)));
            }
            if (syncMsgType === syncProtocol.messageYjsSyncStep2 && !initialSyncDone) {
              initialSyncDone = true;
              // Record any pre-existing markers so catch-up is never counted as live latency
              const existing = ytext.toString();
              const re = /\[M:\d+:[OG]:\d+:\d+\]/g;
              let m;
              while ((m = re.exec(existing)) !== null) {
                seenMarkers.add(m[0]);
              }
            }
          } else if (msgType === MsgType.Stateless) {
            const payload = decoding.readVarString(dec);
            const parsed = JSON.parse(payload);
            if (parsed && parsed.type === "latency_pong" && parsed.nonce) {
              const started = pendingPings.get(parsed.nonce);
              if (started !== undefined) {
                pendingPings.delete(parsed.nonce);
                wsRttMs.add(Date.now() - started);
              }
            }
          } else if (msgType === MsgType.SyncStatus) {
            // Read and acknowledge server sync confirmation cleanly
            decoding.readVarInt(dec);
          }
        } catch {
          localErrors += 1;
          syncErrorRate.add(1);
        }
      });

      socket.on("error", () => {
        localErrors += 1;
        syncErrorRate.add(1);
      });

      // Wait WARMUP_MS after connect before emitting measured live edits
      socket.setTimeout(() => {
        warmupOver = true;
        sendPing();
        socket.setInterval(sendDocUpdate, TYPE_INTERVAL_MS);
        socket.setInterval(sendPing, 5000);
      }, WARMUP_MS);

      // Graceful close after WARMUP_MS + DURATION_SEC
      socket.setTimeout(
        () => {
          syncErrorRate.add(localErrors > 0 ? 1 : 0);
          socket.close();
        },
        WARMUP_MS + DURATION_SEC * 1000
      );
    }
  );

  check(wsRes, {
    "ws status is 101": (r) => r && r.status === 101,
  });
  if (!wsRes || wsRes.status !== 101) {
    syncErrorRate.add(1);
    authFailures.add(1);
  }
}

export function teardown(data) {
  if (!data || !Array.isArray(data.rooms) || !data.createdByScript) {
    return;
  }
  for (const room of data.rooms) {
    const delRes = http.del(`${BASE_URL}/api/v1/rooms/${room.slug}`, null, {
      headers: apiHeaders(room.ownerCookie, false),
      jar: new http.CookieJar(),
    });
    if (delRes.status !== 204 && delRes.status !== 404) {
      console.error(
        `[k6 teardown] Failed to delete room ${room.slug}: HTTP ${delRes.status} ${delRes.body}`
      );
    }
  }
}

export function handleSummary(summary) {
  const sent = summary.metrics?.pairprep_sent_updates?.values?.count ?? 0;
  const received = summary.metrics?.pairprep_received_updates?.values?.count ?? 0;
  const deliveryRatio = sent > 0 ? received / sent : 0;
  const lat = summary.metrics?.pairprep_sync_latency_ms?.values ?? {};
  const rtt = summary.metrics?.pairprep_ws_rtt_ms?.values ?? {};
  const errRate = summary.metrics?.pairprep_sync_errors?.values?.rate ?? 0;
  const authFail = summary.metrics?.pairprep_auth_failures?.values?.count ?? 0;

  const passed =
    received > 0 &&
    deliveryRatio >= MIN_DELIVERY_RATIO &&
    errRate < 0.01 &&
    authFail === 0;

  const text = [
    "",
    "=== PairPrep k6 WebSocket Smoke Summary ===",
    `Target URL      : ${BASE_URL}`,
    `Rooms / VUs     : ${ROOM_COUNT} rooms x 2 connections (${ROOM_COUNT * 2} VUs)`,
    `Duration        : ${DURATION_SEC}s (+ ${WARMUP_MS / 1000}s warmup), interval=${TYPE_INTERVAL_MS}ms`,
    `Sent / Received : ${sent} / ${received} (delivery=${(deliveryRatio * 100).toFixed(2)}%, min=${(MIN_DELIVERY_RATIO * 100).toFixed(0)}%)`,
    `Sync Latency    : p50=${(lat.med ?? 0).toFixed(1)}ms  p95=${(lat["p(95)"] ?? 0).toFixed(1)}ms  p99=${(lat["p(99)"] ?? 0).toFixed(1)}ms  max=${(lat.max ?? 0).toFixed(1)}ms`,
    `WS Ping RTT     : p50=${(rtt.med ?? 0).toFixed(1)}ms  p95=${(rtt["p(95)"] ?? 0).toFixed(1)}ms  max=${(rtt.max ?? 0).toFixed(1)}ms`,
    `Error / AuthFail: errRate=${(errRate * 100).toFixed(2)}%  authFailures=${authFail}`,
    `Status          : ${passed ? "PASS" : "FAIL"}`,
    "===========================================",
    "",
  ].join("\n");

  if (!passed) {
    // Signal non-zero exit code to Docker / CI when delivery ratio or received count fails
    summary.state = summary.state || {};
    throw new Error(
      `${text}\n[k6] Smoke test failed delivery/error checks (received=${received}, deliveryRatio=${deliveryRatio.toFixed(4)})`
    );
  }

  return {
    stdout: text,
  };
}
