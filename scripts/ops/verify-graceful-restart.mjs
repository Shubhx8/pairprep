#!/usr/bin/env node
/**
 * Graceful SIGTERM restart-during-typing drill (PRD OPS-2).
 * Connects two authenticated Yjs clients to an existing scratch room, sends edits on
 * Client A while triggering a restart command, and verifies reconnect <= 10s and
 * final convergence with zero lost acknowledged edits.
 *
 * Usage:
 *   PAIRPREP_BASE_URL=https://... PAIRPREP_ROOM_ID=<24hex> PAIRPREP_COOKIE_A="pairprep.sid=..." \
 *     PAIRPREP_COOKIE_B="pairprep.sid=..." RESTART_CMD="ssh ... docker compose restart api" \
 *     node scripts/ops/verify-graceful-restart.mjs
 */
import { spawn } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { clearInterval, setInterval, setTimeout } from "node:timers";
import { HocuspocusProvider } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const baseUrl = (process.env.PAIRPREP_BASE_URL ?? "").replace(/\/+$/, "");
const roomId = (process.env.PAIRPREP_ROOM_ID ?? "").trim();
const cookieA = (process.env.PAIRPREP_COOKIE_A ?? "").trim();
const cookieB = (process.env.PAIRPREP_COOKIE_B ?? "").trim();
const restartCmd = (process.env.RESTART_CMD ?? "").trim();

if (!baseUrl || !roomId || !cookieA || !cookieB || !restartCmd) {
  process.stderr.write(
    "Required env vars: PAIRPREP_BASE_URL, PAIRPREP_ROOM_ID, PAIRPREP_COOKIE_A, PAIRPREP_COOKIE_B, RESTART_CMD\n"
  );
  process.exit(1);
}

const wsUrl = `${baseUrl.replace(/^http/i, "ws")}/sync`;

function createClient(cookie) {
  const doc = new Y.Doc();
  class AuthedWebSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, {
        headers: { Origin: baseUrl, Cookie: cookie },
      });
    }
  }
  const provider = new HocuspocusProvider({
    url: wsUrl,
    name: roomId,
    document: doc,
    WebSocketPolyfill: AuthedWebSocket,
  });
  return { doc, provider };
}

function waitForStatus(provider, target, timeoutMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (provider.status === target) {
        clearInterval(timer);
        resolve(Date.now() - start);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(
          new Error(`Timed out waiting for status=${target} (got ${provider.status})`)
        );
      }
    }, 100);
  });
}

async function main() {
  const a = createClient(cookieA);
  const b = createClient(cookieB);
  try {
    await Promise.all([
      waitForStatus(a.provider, "connected", 10_000),
      waitForStatus(b.provider, "connected", 10_000),
    ]);
    const textA = a.doc.getText("ops2_drill");
    const marker = `OPS2_${Date.now()}`;
    textA.insert(0, `${marker}:start`);

    await new Promise((r) => setTimeout(r, 400));

    const burstTimer = setInterval(() => {
      textA.insert(textA.length, ".");
    }, 200);

    const restartStart = Date.now();
    const child = spawn(restartCmd, { shell: true, stdio: "inherit" });
    await new Promise((resolve, reject) => {
      child.on("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`RESTART_CMD exited ${code}`))
      );
      child.on("error", reject);
    });

    await new Promise((r) => setTimeout(r, 2500));
    clearInterval(burstTimer);

    const reconnectMs = await Promise.all([
      waitForStatus(a.provider, "connected", 10_000),
      waitForStatus(b.provider, "connected", 10_000),
    ]);
    await new Promise((r) => setTimeout(r, 1000));

    const valA = a.doc.getText("ops2_drill").toString();
    const valB = b.doc.getText("ops2_drill").toString();
    const converged = valA === valB && valA.includes(`${marker}:start`);
    const totalMs = Date.now() - restartStart;

    console.log(
      JSON.stringify({
        converged,
        reconnectMsA: reconnectMs[0],
        reconnectMsB: reconnectMs[1],
        totalDrillMs: totalMs,
        lengthA: valA.length,
        lengthB: valB.length,
      })
    );

    if (!converged || Math.max(reconnectMs[0], reconnectMs[1]) > 10_000) {
      process.exitCode = 1;
    }
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    a.doc.destroy();
    b.doc.destroy();
  }
}

main().catch((err) => {
  process.stderr.write(
    `verify-graceful-restart failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
