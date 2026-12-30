/* global __ENV, console */
import http from "k6/http";
import ws from "k6/ws";
import exec from "k6/execution";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

/**
 * T27 — Phase 2 Smoke Load Test: 10 Rooms x 2 WS Conns + Concurrent Python & C++20 Submit (k6)
 *
 * Usage (via Docker grafana/k6:0.55.0 — zero npm dependencies):
 *   docker run --rm -i \
 *     -e BASE_URL="https://pairprep-live.eastasia.cloudapp.azure.com" \
 *     -e PAIRPREP_COOKIE_A="pairprep.sid=..." \
 *     -e PAIRPREP_COOKIE_B="pairprep.sid=..." \
 *     -e SUBMIT_PROBLEM_SLUG="pilot-two-sum" \
 *     -e ROOM_COUNT="10" \
 *     -e DURATION_SEC="300" \
 *     -e JUDGE_INTERVAL_SEC="35" \
 *     -v "${PWD}/scripts/load:/scripts" \
 *     grafana/k6:0.55.0 run /scripts/k6-phase2-smoke.js
 *
 * Stage 2 VM-side 85% RAM auto-abort watcher (run concurrently in a second PowerShell tab):
 *   ssh -i "<path-to-pairprep-vm_key.pem>" azureuser@pairprep-live.eastasia.cloudapp.azure.com `
 *     'while true; do read _ total used _ <<< $(free -m | awk "/^Mem:/ {print \$1,\$2,\$3,\$4}"); pct=$((used * 100 / total)); cnt=$(sudo docker ps -aq --filter label=pairprep=sandbox | wc -l); echo "$(date -u +%H:%M:%S) RAM=${used}/${total}MiB (${pct}%) sandbox_containers=${cnt}"; if [ "$pct" -ge 85 ]; then echo "ABORT_THRESHOLD_REACHED >=85%"; exit 2; fi; sleep 10; done'
 *   (If VM watcher prints ABORT_THRESHOLD_REACHED >=85%, press Ctrl+C on the k6 terminal immediately.)
 *
 * Client-side abort guard:
 *   judge_submit polls GET /healthz every cycle; if HTTP != 200 or sandbox != "ok" twice in a row,
 *   calls exec.test.abort() immediately.
 */

const BASE_URL = (__ENV.BASE_URL || "http://host.docker.internal:3001").replace(
  /\/+$/,
  ""
);
const ORIGIN = (__ENV.ORIGIN || BASE_URL).replace(/\/+$/, "");
const WS_URL = BASE_URL.replace(/^http/, "ws") + "/sync";
const COOKIE_A = __ENV.PAIRPREP_COOKIE_A || "";
const COOKIE_B = __ENV.PAIRPREP_COOKIE_B || "";
const SUBMIT_PROBLEM_SLUG = __ENV.SUBMIT_PROBLEM_SLUG || "pilot-two-sum";
const ROOM_COUNT = Math.max(1, parseInt(__ENV.ROOM_COUNT || "10", 10));
const ROOM_SPLIT_A = __ENV.ROOM_SPLIT_A
  ? Math.max(0, parseInt(__ENV.ROOM_SPLIT_A, 10))
  : Math.ceil(ROOM_COUNT / 2);
const DURATION_SEC = Math.max(20, parseInt(__ENV.DURATION_SEC || "300", 10));
const WARMUP_MS = Math.max(1000, parseInt(__ENV.WARMUP_MS || "5000", 10));
const TYPE_INTERVAL_MS = Math.max(250, parseInt(__ENV.TYPE_INTERVAL_MS || "1000", 10));
const JUDGE_INTERVAL_SEC = Math.max(10, parseInt(__ENV.JUDGE_INTERVAL_SEC || "35", 10));
const MIN_DELIVERY_RATIO = parseFloat(__ENV.MIN_DELIVERY_RATIO || "0.95");
const MAX_SYNC_P95_MS = parseFloat(__ENV.MAX_SYNC_P95_MS || "350");
const HOCUSPOCUS_PROVIDER_VERSION = "4.7.1";

const PYTHON_TWO_SUM = `class Solution:
    def twoSum(self, nums, target):
        seen = {}
        for i, n in enumerate(nums):
            if target - n in seen:
                return [seen[target - n], i]
            seen[n] = i
        return []
`;

const CPP_TWO_SUM = `#include <vector>
#include <unordered_map>
class Solution {
public:
    std::vector<int> twoSum(std::vector<int>& nums, int target) {
        std::unordered_map<int, int> seen;
        for (int i = 0; i < (int)nums.size(); ++i) {
            auto it = seen.find(target - nums[i]);
            if (it != seen.end()) return {it->second, i};
            seen[nums[i]] = i;
        }
        return {};
    }
};
`;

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
const judgeDurationMs = new Trend("pairprep_judge_duration_ms", true);
const syncErrorRate = new Rate("pairprep_sync_errors");
const judgeErrorRate = new Rate("pairprep_judge_errors");
const sentUpdates = new Counter("pairprep_sent_updates");
const receivedUpdates = new Counter("pairprep_received_updates");
const judgeCompleted = new Counter("pairprep_judge_completed");
const authFailures = new Counter("pairprep_auth_failures");

export const options = {
  setupTimeout: "120s",
  teardownTimeout: "120s",
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
  scenarios: {
    smoke_ws: {
      executor: "per-vu-iterations",
      exec: "wsSmoke",
      vus: ROOM_COUNT * 2,
      iterations: 1,
      maxDuration: `${DURATION_SEC + WARMUP_MS / 1000 + 45}s`,
    },
    judge_submit: {
      executor: "per-vu-iterations",
      exec: "judgeLoop",
      vus: 1,
      iterations: 1,
      startTime: `${Math.ceil(WARMUP_MS / 1000)}s`,
      maxDuration: `${DURATION_SEC + 60}s`,
    },
  },
  thresholds: {
    pairprep_sync_errors: ["rate<0.01"],
    pairprep_auth_failures: ["count==0"],
    pairprep_sync_latency_ms: [`p(95)<${MAX_SYNC_P95_MS}`],
    pairprep_judge_errors: ["rate<0.05"],
    pairprep_judge_completed: ["count>=1"],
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
  if (!COOKIE_A) {
    throw new Error("Missing PAIRPREP_COOKIE_A environment variable.");
  }
  const rooms = [];
  for (let i = 0; i < ROOM_COUNT; i++) {
    const ownerCookie = COOKIE_B && i >= ROOM_SPLIT_A ? COOKIE_B : COOKIE_A;
    const body = {
      title: `k6-p2-smoke-${String(i + 1).padStart(2, "0")}`,
      language: "python",
      ...(i === 0 ? { problemId: SUBMIT_PROBLEM_SLUG } : {}),
    };
    const createRes = http.post(`${BASE_URL}/api/v1/rooms`, JSON.stringify(body), {
      headers: apiHeaders(ownerCookie, true),
      jar: new http.CookieJar(),
    });
    if (createRes.status !== 201) {
      throw new Error(
        `Room create ${i + 1}/${ROOM_COUNT} failed: HTTP ${createRes.status} ${createRes.body}`
      );
    }
    const created = createRes.json();
    const guestJar = new http.CookieJar();
    const joinRes = http.post(
      `${BASE_URL}/api/v1/rooms/${created.room.slug}/join`,
      JSON.stringify({ displayName: `k6-p2-guest-${i + 1}` }),
      { headers: apiHeaders("", false), jar: guestJar }
    );
    if (joinRes.status !== 200) {
      throw new Error(
        `Guest join ${i + 1}/${ROOM_COUNT} failed: HTTP ${joinRes.status} ${joinRes.body}`
      );
    }
    const guestCookie =
      extractSetCookiePair(joinRes, "pairprep.guest") ||
      extractSetCookiePair(joinRes, "pairprep.sid");
    if (!guestCookie) {
      throw new Error(`No guest cookie returned for room ${created.room.slug}`);
    }
    rooms.push({
      roomId: created.room.id,
      slug: created.room.slug,
      ownerCookie,
      guestCookie,
    });
  }
  return { rooms };
}

export function wsSmoke(data) {
  const vuIdx = exec.scenario.iterationInInstance;
  const roomIdx = vuIdx % data.rooms.length;
  const isOwner = vuIdx < data.rooms.length;
  const room = data.rooms[roomIdx];
  if (!room) {
    throw new Error(`Invalid room lookup for vuIdx=${vuIdx}, rooms=${data.rooms.length}`);
  }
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

  ytext.observe((_event, tr) => {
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
    { headers: { Origin: ORIGIN, Cookie: cookieHeader } },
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
          const dec = decoding.createDecoder(new Uint8Array(raw));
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
              const existing = ytext.toString();
              const re = /\[M:\d+:[OG]:\d+:\d+\]/g;
              let m;
              while ((m = re.exec(existing)) !== null) {
                seenMarkers.add(m[0]);
              }
            }
          } else if (msgType === MsgType.Stateless) {
            const parsed = JSON.parse(decoding.readVarString(dec));
            if (parsed && parsed.type === "latency_pong" && parsed.nonce) {
              const started = pendingPings.get(parsed.nonce);
              if (started !== undefined) {
                pendingPings.delete(parsed.nonce);
                wsRttMs.add(Date.now() - started);
              }
            }
          } else if (msgType === MsgType.SyncStatus) {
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

      socket.setTimeout(() => {
        warmupOver = true;
        sendPing();
        socket.setInterval(sendDocUpdate, TYPE_INTERVAL_MS);
        socket.setInterval(sendPing, 5000);
      }, WARMUP_MS);

      socket.setTimeout(
        () => {
          syncErrorRate.add(localErrors > 0 ? 1 : 0);
          socket.close();
        },
        WARMUP_MS + DURATION_SEC * 1000
      );
    }
  );

  check(wsRes, { "ws status is 101": (r) => r && r.status === 101 });
  if (!wsRes || wsRes.status !== 101) {
    syncErrorRate.add(1);
    authFailures.add(1);
  }
}

export function judgeLoop(data) {
  const targetRoom = data.rooms[0];
  const endMs = Date.now() + DURATION_SEC * 1000;
  let consecutiveHealthFailures = 0;
  let round = 0;

  while (Date.now() < endMs - 5000) {
    // Client-side healthz + sandbox guard
    const healthRes = http.get(`${BASE_URL}/healthz`, { timeout: "5s" });
    let healthOk = false;
    try {
      const h = healthRes.json();
      healthOk = healthRes.status === 200 && h.db === "ok" && h.sandbox === "ok";
    } catch {
      healthOk = false;
    }
    if (!healthOk) {
      consecutiveHealthFailures += 1;
      console.error(
        `[k6 judge] healthz degraded (${consecutiveHealthFailures}/2): HTTP ${healthRes.status}`
      );
      if (consecutiveHealthFailures >= 2) {
        exec.test.abort("healthz or sandbox degraded during load test");
        return;
      }
    } else {
      consecutiveHealthFailures = 0;
    }

    const useCpp = round % 2 === 1;
    const language = useCpp ? "cpp" : "python";
    const source = useCpp ? CPP_TWO_SUM : PYTHON_TWO_SUM;
    round += 1;

    const startMs = Date.now();
    // Fresh Idempotency-Key per submit so every cycle executes a real sandbox job
    const subRes = http.post(
      `${BASE_URL}/api/v1/rooms/${targetRoom.slug}/submit`,
      JSON.stringify({ language, source }),
      {
        headers: apiHeaders(targetRoom.ownerCookie, true),
        jar: new http.CookieJar(),
        timeout: "15s",
      }
    );

    if (subRes.status !== 202 && subRes.status !== 200) {
      judgeErrorRate.add(1);
      console.error(
        `[k6 judge] ${language} submit failed: HTTP ${subRes.status} ${subRes.body}`
      );
      sleep(JUDGE_INTERVAL_SEC);
      continue;
    }

    let submissionId = "";
    try {
      const sb = subRes.json();
      submissionId = sb.submissionId || sb.submission?.id || "";
    } catch {
      submissionId = "";
    }

    let finished = false;
    const pollDeadline = Date.now() + 45_000;
    while (Date.now() < pollDeadline) {
      const listRes = http.get(
        `${BASE_URL}/api/v1/rooms/${targetRoom.slug}/submissions?limit=5`,
        {
          headers: apiHeaders(targetRoom.ownerCookie, false),
          jar: new http.CookieJar(),
          timeout: "10s",
        }
      );
      if (listRes.status === 200) {
        try {
          const parsed = listRes.json();
          const items = parsed.items || parsed.submissions || [];
          const hit = submissionId
            ? items.find((s) => (s.submissionId || s.id) === submissionId)
            : items[0];
          if (hit && (hit.status === "finished" || hit.status === "failed")) {
            const elapsedMs = Date.now() - startMs;
            judgeDurationMs.add(elapsedMs);
            console.log(
              `[k6 judge] ${language} finished: verdict=${hit.verdictSummary || "unknown"} (${hit.passedTests ?? "?"}/${hit.totalTests ?? "?"}) in ${elapsedMs}ms`
            );
            if (hit.status === "finished" && hit.verdictSummary === "Accepted") {
              judgeCompleted.add(1);
              judgeErrorRate.add(0);
            } else {
              judgeErrorRate.add(1);
            }
            finished = true;
            break;
          }
        } catch {
          // continue polling
        }
      }
      sleep(2);
    }

    if (!finished) {
      judgeErrorRate.add(1);
      console.error(`[k6 judge] ${language} submission timed out waiting for verdict`);
    }

    const remainingMs = endMs - Date.now();
    if (remainingMs <= 1000) break;
    sleep(Math.min(JUDGE_INTERVAL_SEC, Math.floor(remainingMs / 1000)));
  }
}

export function teardown(data) {
  if (!data || !Array.isArray(data.rooms)) return;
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
  const jdur = summary.metrics?.pairprep_judge_duration_ms?.values ?? {};
  const jdone = summary.metrics?.pairprep_judge_completed?.values?.count ?? 0;
  const jerr = summary.metrics?.pairprep_judge_errors?.values?.rate ?? 0;
  const errRate = summary.metrics?.pairprep_sync_errors?.values?.rate ?? 0;
  const authFail = summary.metrics?.pairprep_auth_failures?.values?.count ?? 0;

  const passed =
    received > 0 &&
    deliveryRatio >= MIN_DELIVERY_RATIO &&
    errRate < 0.01 &&
    authFail === 0 &&
    jdone >= 1 &&
    jerr < 0.05;

  const text = [
    "",
    "=== PairPrep Phase 2 k6 Smoke Summary (WS + Concurrent Judge) ===",
    `Target URL      : ${BASE_URL}`,
    `Rooms / VUs     : ${ROOM_COUNT} rooms x 2 WS + 1 judge VU`,
    `Duration        : ${DURATION_SEC}s (+ ${WARMUP_MS / 1000}s warmup), judgeEvery=${JUDGE_INTERVAL_SEC}s`,
    `Sent / Received : ${sent} / ${received} (delivery=${(deliveryRatio * 100).toFixed(2)}%, min=${(MIN_DELIVERY_RATIO * 100).toFixed(0)}%)`,
    `Sync Latency    : p50=${(lat.med ?? 0).toFixed(1)}ms  p95=${(lat["p(95)"] ?? 0).toFixed(1)}ms  p99=${(lat["p(99)"] ?? 0).toFixed(1)}ms  max=${(lat.max ?? 0).toFixed(1)}ms`,
    `WS Ping RTT     : p50=${(rtt.med ?? 0).toFixed(1)}ms  p95=${(rtt["p(95)"] ?? 0).toFixed(1)}ms  max=${(rtt.max ?? 0).toFixed(1)}ms`,
    `Judge Submit    : completed=${jdone}  errRate=${(jerr * 100).toFixed(2)}%  p50=${(jdur.med ?? 0).toFixed(0)}ms  max=${(jdur.max ?? 0).toFixed(0)}ms`,
    `Error / AuthFail: errRate=${(errRate * 100).toFixed(2)}%  authFailures=${authFail}`,
    `Status          : ${passed ? "PASS" : "FAIL"}`,
    "================================================================",
    "",
  ].join("\n");

  if (!passed) {
    throw new Error(
      `${text}\n[k6] Phase 2 smoke failed checks (delivery=${deliveryRatio.toFixed(4)}, judgeDone=${jdone}, judgeErr=${jerr})`
    );
  }
  return { stdout: text };
}
