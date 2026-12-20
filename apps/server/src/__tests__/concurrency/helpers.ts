import express from "express";
import request from "supertest";
import type { RunnerExecuteResponse } from "@pairprep/shared";
import { csrfProtection } from "../../middleware/csrf.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import {
  GUEST_COOKIE_NAME,
  identify,
  signGuestCookie,
} from "../../middleware/identity.js";
import {
  createRunRateLimiters,
  type RunRateLimiters,
} from "../../middleware/runRateLimiter.js";
import { roomsRouter } from "../../routes/rooms.js";
import { createRunsRouter } from "../../routes/runs.js";
import type { RunQueue, SocketBroadcaster } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { guestRepo } from "../../repos/guestRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { userRepo } from "../../repos/userRepo.js";
import { passport } from "../../auth/passport.js";
import { vi } from "vitest";

export interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

export function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Releases all `count` callers on the exact same microtask once the last caller arrives.
 */
export function createBarrier(count: number): () => Promise<void> {
  let arrived = 0;
  const gate = createDeferred<void>();
  return async () => {
    arrived++;
    if (arrived >= count) {
      gate.resolve();
    }
    await gate.promise;
  };
}

/**
 * Seeded Mulberry32 PRNG matching ed2Convergence.test.ts for deterministic replay.
 */
export function createSeededPrng(seed: number): () => number {
  let s = seed >>> 0;
  return function next(): number {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CapturedBroadcast {
  readonly room: string;
  readonly event: string;
  readonly payload: unknown;
}

export function createFakeBroadcaster() {
  const events: CapturedBroadcast[] = [];
  const broadcaster: SocketBroadcaster = {
    to(room: string) {
      return {
        emit(event: string, payload: unknown) {
          events.push({ room, event, payload });
        },
      };
    },
  };
  return { events, broadcaster };
}

export function makeExecResponse(
  runId: string,
  overrides: Partial<RunnerExecuteResponse> = {}
): RunnerExecuteResponse {
  return {
    runId,
    verdict: "Completed",
    exitCode: 0,
    signal: null,
    stdout: `ok:${runId}\n`,
    stderr: "",
    truncated: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    durationMs: 12,
    peakOutputBytes: 16,
    oomKilled: false,
    timedOut: false,
    ...overrides,
  };
}

export function createIsolatedConcurrencyApp(options: {
  runQueue: RunQueue;
  runStore: RunStore;
  rateLimiters?: RunRateLimiters;
}) {
  const app = express();
  app.use(express.json());
  app.use(identify);
  app.use(csrfProtection);
  app.use("/api/v1/rooms", roomsRouter);
  app.use(
    "/api/v1",
    createRunsRouter({
      runQueue: options.runQueue,
      runStore: options.runStore,
      isRunnerEnabled: () => true,
      rateLimiters: options.rateLimiters ?? createRunRateLimiters(),
    })
  );
  app.use(errorHandler);
  return app;
}

export async function createRoomWithOwner(
  ownerId: string,
  displayName = "Owner",
  title = "Concurrency Test Room"
) {
  const room = await roomRepo.createRoom({
    title,
    ownerId,
    type: "practice",
    language: "python",
  });
  await roomMemberRepo.addMember({
    roomId: room.id,
    memberId: ownerId,
    displayName,
    role: "owner",
  });
  return room;
}

export async function createGuestEditor(
  roomId: string,
  displayName: string,
  role: "editor" | "viewer" = "editor"
) {
  const guest = await guestRepo.createGuest(displayName, roomId);
  const member = await roomMemberRepo.addMember({
    roomId,
    memberId: guest.id,
    displayName,
    role,
    isGuest: true,
    guestExpiresAt: guest.expiresAt,
  });
  const cookie = `${GUEST_COOKIE_NAME}=${signGuestCookie(guest.id)}`;
  return { guest, member, cookie };
}

export async function createAuthenticatedUserAgent(
  app: express.Express,
  name: string,
  suffix: string
) {
  const user = await userRepo.upsertUser({
    provider: "google",
    providerId: `conc_${suffix}_${Date.now()}_${Math.random()}`,
    displayName: name,
    email: `conc_${suffix}_${Date.now()}_${Math.random()}@example.com`,
  });

  vi.spyOn(passport, "authenticate").mockImplementation(
    (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
      const cb =
        typeof optionsOrCallback === "function"
          ? (optionsOrCallback as (err: unknown, u?: unknown) => void)
          : (callback as ((err: unknown, u?: unknown) => void) | undefined);
      return ((_req: unknown, res: { redirect: (url: string) => void }) => {
        if (cb) cb(null, user);
        else res.redirect("https://accounts.google.com/o/oauth2/v2/auth?state=ok");
      }) as unknown as ReturnType<typeof passport.authenticate>;
    }
  );

  const agent = request.agent(app);
  await agent.get("/api/v1/auth/google");
  await agent.get("/api/v1/auth/callback/google?code=ok&state=ok");
  return { agent, user };
}
