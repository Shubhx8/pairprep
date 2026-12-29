import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Request, Response } from "express";
import { ProblemBankFileSchema, normalizeJudgeOutput } from "@pairprep/shared/problems";
import app from "../../index.js";
import { setupTestDb, teardownTestDb, clearTestDb } from "../db/testDb.js";
import { userRepo } from "../../repos/userRepo.js";
import { problemRepo } from "../../repos/problemRepo.js";
import { problemTestRepo } from "../../repos/problemTestRepo.js";
import { ProblemModel } from "../../models/problems.js";
import { ProblemTestModel } from "../../models/problem_tests.js";
import { GuestModel } from "../../models/guests.js";
import { RoomModel } from "../../models/rooms.js";
import { GUEST_COOKIE_NAME, signGuestCookie } from "../../middleware/identity.js";
import { passport } from "../../auth/passport.js";
import { authRateLimiter } from "../../middleware/authRateLimiter.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bankDir = path.resolve(__dirname, "../../../../../content/problems/bank");

function loadBankProblemFiles() {
  const files = fs
    .readdirSync(bankDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  return files.map((file) =>
    ProblemBankFileSchema.parse(
      JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"))
    )
  );
}

async function seedBankProblems(
  problems: ReturnType<typeof loadBankProblemFiles>,
  concurrency = 4
) {
  let seededProblems = 0;
  let seededTests = 0;
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(concurrency, problems.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < problems.length) {
        const p = problems[nextIdx++];
        if (!p) break;
        const saved = await problemRepo.upsertBankProblem({
          slug: p.slug,
          title: p.title,
          statementMd: p.statementMd,
          constraintsMd: p.constraintsMd,
          difficulty: p.difficulty,
          topics: p.topics,
          ...(p.category !== undefined ? { category: p.category } : {}),
          ...(p.tracks !== undefined ? { tracks: p.tracks } : {}),
          ...(p.roadmapOrder !== undefined ? { roadmapOrder: p.roadmapOrder } : {}),
          samples: p.samples,
          starterCode: p.starterCode,
          source: p.source,
          license: p.license,
          testCount: p.tests.length,
          hiddenTestCount: p.tests.filter((t) => t.isHidden).length,
        });
        const inserted = await problemTestRepo.replaceTestsForProblem(
          String(saved._id),
          p.tests
        );
        seededTests += inserted;
        seededProblems++;
      }
    })
  );
  return { seededProblems, seededTests };
}

function selectFilterFixture(problems: ReturnType<typeof loadBankProblemFiles>) {
  const picked = new Map<string, (typeof problems)[number]>();
  for (const p of problems
    .filter((x) => x.topics.includes("sliding-window"))
    .slice(0, 4)) {
    picked.set(p.slug, p);
  }
  for (const p of problems.filter((x) => x.difficulty === "easy").slice(0, 4)) {
    picked.set(p.slug, p);
  }
  for (const p of problems) {
    if (picked.size >= 12) break;
    picked.set(p.slug, p);
  }
  return Array.from(picked.values());
}

const HIDDEN_CANARY = "CANARY_HIDDEN_T18_9f3a";

describe("Problem Bank API & Hidden-Test Isolation (/api/v1/problems)", () => {
  beforeAll(async () => {
    await setupTestDb("problems_api_t18");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
    authRateLimiter.resetKey("127.0.0.1");
    authRateLimiter.resetKey("::ffff:127.0.0.1");
    authRateLimiter.resetKey("::1");
  });

  async function createAuthenticatedAgent(name: string) {
    const user = await userRepo.upsertUser({
      provider: "google",
      providerId: `sub_prob_${name}_${Date.now()}_${Math.random()}`,
      displayName: name,
      email: `${name.toLowerCase().replace(/\s+/g, ".")}@pairprep.test`,
    });

    const spy = vi
      .spyOn(passport, "authenticate")
      .mockImplementation(
        (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
          const cb =
            typeof optionsOrCallback === "function"
              ? (optionsOrCallback as (err: unknown, user?: unknown) => void)
              : (callback as ((err: unknown, user?: unknown) => void) | undefined);
          return ((_req: Request, res: Response) => {
            if (cb) {
              cb(null, user);
            } else {
              res.redirect("/");
            }
          }) as unknown as ReturnType<typeof passport.authenticate>;
        }
      );

    const agent = request.agent(app);
    await agent.get("/api/v1/auth/google");
    await agent
      .get("/api/v1/auth/callback/google?code=mock_code&state=mock_state")
      .expect(302);
    spy.mockRestore();
    return { agent, user };
  }

  async function seedCanaryBankProblem() {
    const problem = await problemRepo.upsertBankProblem({
      slug: "canary-array-sum",
      title: "Canary Array Sum",
      statementMd: "Sum the array.",
      constraintsMd: "1 <= n <= 10",
      difficulty: "easy",
      topics: ["arrays", "math"],
      samples: [
        { input: "2\n1 2\n", expected: "3\n" },
        { input: "2\n4 5\n", expected: "9\n" },
      ],
      starterCode: { python: "pass", cpp: "int main(){}", javascript: "0;" },
      source: "pairprep-original-mit",
      license: "MIT",
      testCount: 6,
      hiddenTestCount: 4,
    });

    await problemTestRepo.replaceTestsForProblem(String(problem._id), [
      {
        order: 0,
        input: "2\n1 2\n",
        expected: "3\n",
        isHidden: false,
        timeLimitMs: 2000,
      },
      {
        order: 1,
        input: "2\n4 5\n",
        expected: "9\n",
        isHidden: false,
        timeLimitMs: 2000,
      },
      {
        order: 2,
        input: `${HIDDEN_CANARY}_IN`,
        expected: `${HIDDEN_CANARY}_OUT`,
        isHidden: true,
        timeLimitMs: 2000,
      },
      { order: 3, input: "1\n0\n", expected: "0\n", isHidden: true, timeLimitMs: 2000 },
      { order: 4, input: "1\n-1\n", expected: "-1\n", isHidden: true, timeLimitMs: 2000 },
      { order: 5, input: "1\n7\n", expected: "7\n", isHidden: true, timeLimitMs: 2000 },
    ]);

    return problem;
  }

  it("rejects anonymous callers and verified guest sessions with 401 UNAUTHORIZED", async () => {
    await seedCanaryBankProblem();

    const anonList = await request(app).get("/api/v1/problems").expect(401);
    expect(anonList.body.error.code).toBe("UNAUTHORIZED");

    await request(app).get("/api/v1/problems/canary-array-sum").expect(401);

    const room = await RoomModel.create({
      slug: "guest-check-room",
      title: "Guest Check",
      ownerId: "507f1f77bcf86cd799439011",
      type: "practice",
      language: "python",
      status: "open",
    });
    const guest = await GuestModel.create({
      displayName: "Guest User",
      roomId: String(room._id),
      expiresAt: new Date(Date.now() + 3600_000),
    });
    const cookie = `${GUEST_COOKIE_NAME}=${signGuestCookie(String(guest._id))}`;

    const guestList = await request(app)
      .get("/api/v1/problems")
      .set("Cookie", cookie)
      .expect(401);
    expect(guestList.body.error.code).toBe("UNAUTHORIZED");
  });

  it("filters by difficulty/topic/q safely, paginates, validates query, and sets Cache-Control", async () => {
    const { agent } = await createAuthenticatedAgent("Alice");
    const bank = selectFilterFixture(loadBankProblemFiles());
    await seedBankProblems(bank);

    const expectedTotal = bank.length;
    const expectedEasy = bank.filter((p) => p.difficulty === "easy").length;
    const expectedSliding = bank.filter((p) =>
      p.topics.includes("sliding-window")
    ).length;

    const resBank = await agent.get("/api/v1/problems").expect(200);
    expect(resBank.headers["cache-control"]).toBe("private, max-age=30");
    expect(resBank.body.items).toHaveLength(expectedTotal);
    expect(resBank.body.nextCursor).toBeNull();

    const easyRes = await agent.get("/api/v1/problems?difficulty=easy").expect(200);
    expect(easyRes.body.items).toHaveLength(expectedEasy);
    for (const item of easyRes.body.items) {
      expect(item.difficulty).toBe("easy");
      expect(item.ownerId).toBeUndefined();
      expect(item.statementMd).toBeUndefined();
    }

    const topicRes = await agent.get("/api/v1/problems?topic=sliding-window").expect(200);
    expect(topicRes.body.items).toHaveLength(expectedSliding);

    // Hostile ReDoS / regex metacharacter query must not throw or match wildly
    const hostileRes = await agent
      .get("/api/v1/problems?q=" + encodeURIComponent("(a+)+$[.*"))
      .expect(200);
    expect(hostileRes.body.items).toEqual([]);

    // Cursor pagination over all bank problems with limit=3 -> zero overlap
    const seenIds = new Set<string>();
    let cursor: string | null = null;
    do {
      const url: string = cursor
        ? `/api/v1/problems?limit=3&cursor=${cursor}`
        : "/api/v1/problems?limit=3";
      const page = await agent.get(url).expect(200);
      expect(page.body.items.length).toBeGreaterThan(0);
      expect(page.body.items.length).toBeLessThanOrEqual(3);
      for (const item of page.body.items as Array<{ id: string }>) {
        expect(seenIds.has(item.id)).toBe(false);
        seenIds.add(item.id);
      }
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seenIds.size).toBe(expectedTotal);

    // Unknown query key rejected by strict Zod schema
    const badQuery = await agent.get("/api/v1/problems?includeHidden=true").expect(400);
    expect(badQuery.body.error.code).toBe("VALIDATION_ERROR");

    // visibility=mine/all must return no-store
    const mineRes = await agent.get("/api/v1/problems?visibility=mine").expect(200);
    expect(mineRes.headers["cache-control"]).toContain("no-store");

    const allRes = await agent.get("/api/v1/problems?visibility=all").expect(200);
    expect(allRes.headers["cache-control"]).toContain("no-store");
  });

  it("enforces private problem ownership isolation (404, no slug leak) and never exposes hidden tests", async () => {
    const bankProb = await seedCanaryBankProblem();
    const { agent: aliceAgent, user: alice } = await createAuthenticatedAgent("Alice");
    const { agent: bobAgent } = await createAuthenticatedAgent("Bob");

    const privProb = await ProblemModel.create({
      slug: "alice-secret-custom",
      title: "Alice Private Problem",
      statementMd: "Private statement",
      constraintsMd: "Private constraints",
      difficulty: "hard",
      topics: ["arrays"],
      samples: [{ input: "1\n", expected: "1\n" }],
      starterCode: { python: "pass", cpp: "int main(){}", javascript: "0;" },
      source: "custom",
      license: "user-owned",
      ownerId: String(alice.id),
      visibility: "private",
      testCount: 1,
      hiddenTestCount: 1,
    });
    await problemTestRepo.replaceTestsForProblem(String(privProb._id), [
      {
        order: 0,
        input: `${HIDDEN_CANARY}_PRIV`,
        expected: `${HIDDEN_CANARY}_PRIV_OUT`,
        isHidden: true,
        timeLimitMs: 2000,
      },
    ]);

    // Bank detail: 200, private max-age=30, zero hidden canary
    const bySlug = await bobAgent.get("/api/v1/problems/canary-array-sum").expect(200);
    expect(bySlug.headers["cache-control"]).toBe("private, max-age=30");
    expect(JSON.stringify(bySlug.body)).not.toContain(HIDDEN_CANARY);

    const byId = await bobAgent.get(`/api/v1/problems/${bankProb._id}`).expect(200);
    expect(byId.body.slug).toBe("canary-array-sum");
    expect(JSON.stringify(byId.body)).not.toContain(HIDDEN_CANARY);

    // Owner reads own private problem: 200, no-store, zero hidden canary
    const aliceRead = await aliceAgent
      .get("/api/v1/problems/alice-secret-custom")
      .expect(200);
    expect(aliceRead.headers["cache-control"]).toContain("no-store");
    expect(JSON.stringify(aliceRead.body)).not.toContain(HIDDEN_CANARY);
    expect(aliceRead.body.ownerId).toBeUndefined();

    // Non-owner reads Alice's private problem by slug and by ID: 404, zero slug reflection
    const bobBySlug = await bobAgent
      .get("/api/v1/problems/alice-secret-custom")
      .expect(404);
    expect(bobBySlug.body.error.code).toBe("PROBLEM_NOT_FOUND");
    expect(bobBySlug.body.error.message).not.toContain("alice-secret-custom");

    await bobAgent.get(`/api/v1/problems/${privProb._id}`).expect(404);

    // List visibility=mine/all never exposes Alice's private problem to Bob
    const bobMine = await bobAgent.get("/api/v1/problems?visibility=mine").expect(200);
    expect(bobMine.body.items).toEqual([]);

    const bobAll = await bobAgent.get("/api/v1/problems?visibility=all").expect(200);
    expect(bobAll.body.items.map((i: { slug: string }) => i.slug)).not.toContain(
      "alice-secret-custom"
    );
  });

  it("separates findVisibleSampleTests vs findAllTestsForJudge in problemTestRepo", async () => {
    const problem = await seedCanaryBankProblem();
    const visible = await problemTestRepo.findVisibleSampleTests(String(problem._id));
    expect(visible).toHaveLength(2);
    expect(visible.every((t) => t.isHidden === false)).toBe(true);
    expect(JSON.stringify(visible)).not.toContain(HIDDEN_CANARY);

    const all = await problemTestRepo.findAllTestsForJudge(String(problem._id));
    expect(all).toHaveLength(6);
    expect(all.filter((t) => t.isHidden)).toHaveLength(4);
    expect(JSON.stringify(all)).toContain(HIDDEN_CANARY);
  });

  it("seeds all bank problems idempotently without duplicates", async () => {
    const bank = loadBankProblemFiles();
    const expectedTests = bank.reduce((acc, p) => acc + p.tests.length, 0);
    const first = await seedBankProblems(bank);
    const second = await seedBankProblems(bank);

    expect(first).toEqual({ seededProblems: bank.length, seededTests: expectedTests });
    expect(second).toEqual({ seededProblems: bank.length, seededTests: expectedTests });
    expect(await ProblemModel.countDocuments({})).toBe(bank.length);
    expect(await ProblemTestModel.countDocuments({})).toBe(expectedTests);
  }, 30_000);

  it("normalizeJudgeOutput detects mismatched output while accepting CRLF/trailing whitespace", () => {
    expect(normalizeJudgeOutput("0 1\r\n")).toBe(normalizeJudgeOutput("0 1\n"));
    expect(normalizeJudgeOutput("0 2\n")).not.toBe(normalizeJudgeOutput("0 1\n"));
  });

  it("PB-4: supports 128 KiB custom tests, enforces UTF-8 byte caps, visible test requirement, and collision-safe slugs", async () => {
    const { agent: aliceAgent, user: alice } = await createAuthenticatedAgent("AlicePB4");
    const { agent: bobAgent } = await createAuthenticatedAgent("BobPB4");

    // 1. Rejects custom problem with zero visible tests
    const noVisible = await aliceAgent
      .post("/api/v1/problems")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Hidden Only",
        statementMd: "Solve it.",
        difficulty: "easy",
        topics: ["arrays"],
        tests: [{ input: "1", expected: "1", isHidden: true }],
      })
      .expect(400);
    expect(noVisible.body.error.code).toBe("VALIDATION_ERROR");

    // 2. Rejects multi-byte UTF-8 input > 16 KiB even when JS string .length <= 16 KiB
    const multiByteOver = "🚀".repeat(4200); // 4200 chars, 16800 UTF-8 bytes
    expect(multiByteOver.length).toBeLessThan(16 * 1024);
    expect(Buffer.byteLength(multiByteOver, "utf8")).toBeGreaterThan(16 * 1024);
    await aliceAgent
      .post("/api/v1/problems")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Emoji Overflow",
        statementMd: "Test UTF-8 bytes.",
        difficulty: "medium",
        topics: ["strings"],
        tests: [
          { input: "1", expected: "1", isHidden: false },
          { input: multiByteOver, expected: "ok", isHidden: true },
        ],
      })
      .expect(400);

    // 3. Accepts ~128 KiB combined tests + ~15 KiB statement via route-scoped 256kb parser
    const bigChunk = "a".repeat(15 * 1024);
    const bigTests = [
      { input: "1", expected: "1", isHidden: false },
      ...Array.from({ length: 7 }, () => ({
        input: bigChunk,
        expected: "ok",
        isHidden: true,
      })),
    ];
    const bigRes = await aliceAgent
      .post("/api/v1/problems")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Large Custom Problem",
        statementMd: "s".repeat(15 * 1024),
        difficulty: "hard",
        topics: ["arrays"],
        tests: bigTests,
      })
      .expect(201);
    expect(bigRes.body.visibility).toBe("private");
    expect(bigRes.body.testCount).toBe(8);
    expect(bigRes.body.hiddenTestCount).toBe(7);

    // 4. Duplicate titles both succeed with collision-safe unique slugs
    const dup1 = await aliceAgent
      .post("/api/v1/problems")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Matrix Spiral Walk",
        statementMd: "Print spiral.",
        difficulty: "medium",
        topics: ["arrays"],
        tests: [
          { input: "1", expected: "1", isHidden: false },
          { input: `${HIDDEN_CANARY}_SECRET`, expected: "42", isHidden: true },
        ],
      })
      .expect(201);

    const dup2 = await aliceAgent
      .post("/api/v1/problems")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Matrix Spiral Walk",
        statementMd: "Print spiral v2.",
        difficulty: "medium",
        topics: ["arrays"],
        tests: [{ input: "2", expected: "2", isHidden: false }],
      })
      .expect(201);
    expect(dup1.body.slug).not.toBe(dup2.body.slug);

    // 5. Cross-user DELETE returns 404 (zero existence leak)
    await bobAgent
      .delete(`/api/v1/problems/${dup1.body.id}`)
      .set("X-Requested-With", "pairprep")
      .expect(404);

    // 6. Owner DELETE succeeds with 204 and removes problem_tests
    await aliceAgent
      .delete(`/api/v1/problems/${dup2.body.id}`)
      .set("X-Requested-With", "pairprep")
      .expect(204);
    expect(await ProblemModel.findById(dup2.body.id)).toBeNull();
    expect(await ProblemTestModel.countDocuments({ problemId: dup2.body.id })).toBe(0);

    // 7. GET /api/v1/rooms/:slug/problem serves attached private problem to guest candidate (no-store, zero hidden canary)
    const createRoomRes = await aliceAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Private Problem Interview",
        type: "interview",
        language: "python",
        problemId: dup1.body.id,
      })
      .expect(201);
    const slug = createRoomRes.body.room.slug as string;

    const guestRes = await request(app)
      .post(`/api/v1/rooms/${slug}/join`)
      .set("X-Requested-With", "pairprep")
      .send({ displayName: "Candidate Guest" })
      .expect(200);
    const guestCookie = guestRes.headers["set-cookie"] as string[] | undefined;
    expect(guestCookie).toBeDefined();

    const roomProbRes = await request(app)
      .get(`/api/v1/rooms/${slug}/problem`)
      .set("Cookie", guestCookie!)
      .expect(200);
    expect(roomProbRes.headers["cache-control"]).toContain("no-store");
    expect(roomProbRes.body.id).toBe(dup1.body.id);
    expect(JSON.stringify(roomProbRes.body)).not.toContain(HIDDEN_CANARY);

    // Non-member Bob gets 403
    await bobAgent.get(`/api/v1/rooms/${slug}/problem`).expect(403);

    // 8. PATCH /api/v1/rooms/:slug/problem swaps starterCode cleanly on cold unmodified room
    const bankProb = await seedCanaryBankProblem();
    const patchRes = await aliceAgent
      .patch(`/api/v1/rooms/${slug}/problem`)
      .set("X-Requested-With", "pairprep")
      .send({ problemId: String(bankProb._id) })
      .expect(200);
    expect(patchRes.body.codeSeeded).toBe(true);
    expect(patchRes.body.room.problemId).toBe(String(bankProb._id));

    const roomDoc = await RoomModel.findOne({ slug }).lean();
    const { EventModel } = await import("../../models/events.js");
    const problemEvents = await EventModel.find({
      roomId: String(roomDoc!._id),
      type: "problem",
    }).lean();
    expect(problemEvents).toHaveLength(1);

    // Suppress unused variable warning
    expect(alice.id).toBeTruthy();
  });

  it("PATCH /api/v1/rooms/:slug/problem updates hot in-RAM Y.Doc when unmodified and preserves edited code", async () => {
    const Y = await import("yjs");
    const { registerLoadedDocument, unregisterLoadedDocument, extractCanonicalDocText } =
      await import("../../sync/persistence.js");

    const { agent: aliceAgent } = await createAuthenticatedAgent("AliceHotDoc");
    const p1 = await problemRepo.upsertBankProblem({
      slug: "hot-swap-p1",
      title: "Hot Swap 1",
      statementMd: "S1",
      constraintsMd: "",
      difficulty: "easy",
      topics: ["arrays"],
      samples: [{ input: "1", expected: "1" }],
      starterCode: { python: "print('p1')", cpp: "int main(){}", javascript: "1;" },
      source: "pairprep-original-mit",
      license: "MIT",
      testCount: 1,
      hiddenTestCount: 0,
    });
    const p2 = await problemRepo.upsertBankProblem({
      slug: "hot-swap-p2",
      title: "Hot Swap 2",
      statementMd: "S2",
      constraintsMd: "",
      difficulty: "easy",
      topics: ["arrays"],
      samples: [{ input: "2", expected: "2" }],
      starterCode: { python: "print('p2')", cpp: "int main(){}", javascript: "2;" },
      source: "pairprep-original-mit",
      license: "MIT",
      testCount: 1,
      hiddenTestCount: 0,
    });

    const createRes = await aliceAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Hot Swap Room",
        type: "practice",
        language: "python",
        problemId: String(p1._id),
      })
      .expect(201);
    const roomId = createRes.body.room.id as string;
    const slug = createRes.body.room.slug as string;

    const liveDoc = new Y.Doc();
    liveDoc.getText("code").insert(0, "print('p1')");
    registerLoadedDocument(roomId, liveDoc);

    try {
      const swap1 = await aliceAgent
        .patch(`/api/v1/rooms/${slug}/problem`)
        .set("X-Requested-With", "pairprep")
        .send({ problemId: String(p2._id) })
        .expect(200);
      expect(swap1.body.codeSeeded).toBe(true);
      expect(extractCanonicalDocText(liveDoc)).toBe("print('p2')");

      // Simulate user editing the active problem's python buffer — next swap must preserve their code
      const p2PythonText = liveDoc.getText(`code:${String(p2._id)}:python`);
      p2PythonText.insert(p2PythonText.length, "\n# user edit");
      const swap2 = await aliceAgent
        .patch(`/api/v1/rooms/${slug}/problem`)
        .set("X-Requested-With", "pairprep")
        .send({ problemId: String(p1._id) })
        .expect(200);
      expect(swap2.body.codeSeeded).toBe(false);
      expect(extractCanonicalDocText(liveDoc)).toContain("# user edit");
    } finally {
      unregisterLoadedDocument(roomId);
      liveDoc.destroy();
    }
  });

  it("T22b-1: serves /catalog, scope-intersected /facets, /random, /saved-problems, and GET /rooms problemMeta (incl. collaborator private title)", async () => {
    const { SubmissionModel } = await import("../../models/submissions.js");
    const { UserModel } = await import("../../models/users.js");
    const { agent: aliceAgent, user: alice } = await createAuthenticatedAgent("AliceHub");
    const { agent: bobAgent, user: bob } = await createAuthenticatedAgent("BobHub");

    const p1 = await problemRepo.upsertBankProblem({
      slug: "hub-p1",
      title: "Hub Two Sum",
      statementMd: "HEAVY_BODY_NEVER_IN_CATALOG",
      constraintsMd: "HEAVY_CONSTRAINTS",
      difficulty: "easy",
      category: "Arrays & Hashing",
      tracks: ["pairprep-150", "blind-75"],
      roadmapOrder: 3,
      topics: ["arrays", "hash-map"],
      samples: [{ input: "[[1],1]", expected: "[0]" }],
      starterCode: { python: "pass", cpp: "int main(){}", javascript: "0;" },
      executionMode: "function",
      source: "pairprep-curated",
      license: "MIT",
      testCount: 10,
      hiddenTestCount: 8,
    });
    const p2 = await problemRepo.upsertBankProblem({
      slug: "hub-p2",
      title: "Hub Valid Stack",
      statementMd: "Stack body",
      constraintsMd: "",
      difficulty: "medium",
      category: "Stack",
      tracks: ["pairprep-150"],
      roadmapOrder: 21,
      topics: ["stack"],
      samples: [{ input: '["()"]', expected: "true" }],
      starterCode: { python: "pass", cpp: "int main(){}", javascript: "0;" },
      executionMode: "function",
      source: "pairprep-curated",
      license: "MIT",
      testCount: 10,
      hiddenTestCount: 8,
    });
    const alicePriv = await ProblemModel.create({
      slug: "alice-hub-private",
      title: "Alice Shared Secret Title",
      statementMd: "Secret statement",
      constraintsMd: "",
      difficulty: "hard",
      topics: ["graphs"],
      samples: [{ input: "1", expected: "1" }],
      starterCode: { python: "pass", cpp: "int main(){}", javascript: "0;" },
      source: "custom",
      license: "user-provided",
      ownerId: String(alice.id),
      visibility: "private",
      testCount: 2,
      hiddenTestCount: 1,
    });

    // Mark p1 solved by Alice + add a stale deleted ID in savedProblemIds
    await SubmissionModel.create({
      roomId: "507f1f77bcf86cd799439011",
      problemId: String(p1._id),
      userId: String(alice.id),
      language: "python",
      codeHash: "sha256_hub_test_1",
      snapshotRef: { snapshotId: "snap_hub_1", docSeq: 0 },
      status: "finished",
      verdictSummary: "Accepted",
      passedTests: 10,
      totalTests: 10,
      sampleDetails: [],
      submittedBy: { id: String(alice.id), displayName: "AliceHub", type: "user" },
      ts: new Date(),
    });
    await UserModel.findByIdAndUpdate(alice.id, {
      $set: { savedProblemIds: ["507f1f77bcf86cd799439099"] },
    });

    // /catalog: deterministic roadmapOrder, zero heavy fields, no-store
    const catRes = await aliceAgent
      .get("/api/v1/problems/catalog?track=pairprep-150")
      .expect(200);
    expect(catRes.headers["cache-control"]).toContain("no-store");
    expect(catRes.body.items.map((i: { slug: string }) => i.slug)).toEqual([
      "hub-p1",
      "hub-p2",
    ]);
    expect(catRes.body.items[0].statementMd).toBeUndefined();
    expect(catRes.body.items[0].starterCode).toBeUndefined();
    expect(JSON.stringify(catRes.body)).not.toContain("HEAVY_BODY_NEVER_IN_CATALOG");

    // Bookmark p1 (valid), reject invalid ObjectId (400), reject foreign private problem (404)
    await aliceAgent
      .post("/api/v1/me/saved-problems/not-an-oid")
      .set("X-Requested-With", "pairprep")
      .expect(400);
    await bobAgent
      .post(`/api/v1/me/saved-problems/${alicePriv._id}`)
      .set("X-Requested-With", "pairprep")
      .expect(404);
    const saveRes = await aliceAgent
      .post(`/api/v1/me/saved-problems/${p1._id}`)
      .set("X-Requested-With", "pairprep")
      .expect(200);
    expect(saveRes.body.problemIds).toContain(String(p1._id));

    // /facets strictly intersects savedTotal & solvedTotal with active track scope (ignores stale ID)
    const facetsRes = await aliceAgent
      .get("/api/v1/problems/facets?track=pairprep-150")
      .expect(200);
    expect(facetsRes.headers["cache-control"]).toContain("no-store");
    expect(facetsRes.body.total).toBe(2);
    expect(facetsRes.body.solvedTotal).toBe(1);
    expect(facetsRes.body.savedTotal).toBe(1); // ignores stale 507f...9099!
    expect(facetsRes.body.byDifficulty.easy).toEqual({ total: 1, solved: 1 });
    expect(facetsRes.body.byDifficulty.medium).toEqual({ total: 1, solved: 0 });
    expect(facetsRes.body.byDifficulty.hard).toEqual({ total: 0, solved: 0 });

    // /facets blind-75 excludes p2
    const b75Facets = await aliceAgent
      .get("/api/v1/problems/facets?track=blind-75")
      .expect(200);
    expect(b75Facets.body.total).toBe(1);
    expect(b75Facets.body.solvedTotal).toBe(1);

    // /random excludes solved p1 and returns p2
    const randRes = await aliceAgent
      .get("/api/v1/problems/random?track=pairprep-150&excludeSolved=true")
      .expect(200);
    expect(randRes.headers["cache-control"]).toContain("no-store");
    expect(randRes.body.slug).toBe("hub-p2");

    // DELETE bookmark
    const delRes = await aliceAgent
      .delete(`/api/v1/me/saved-problems/${p1._id}`)
      .set("X-Requested-With", "pairprep")
      .expect(200);
    expect(delRes.body.problemIds).not.toContain(String(p1._id));

    // Saved cap 250 returns 409 SAVED_LIMIT_EXCEEDED
    await UserModel.findByIdAndUpdate(bob.id, {
      $set: {
        savedProblemIds: Array.from({ length: 250 }, (_, i) =>
          String(i).padStart(24, "a")
        ),
      },
    });
    const capRes = await bobAgent
      .post(`/api/v1/me/saved-problems/${p2._id}`)
      .set("X-Requested-With", "pairprep")
      .expect(409);
    expect(capRes.body.error.code).toBe("SAVED_LIMIT_EXCEEDED");

    // GET /api/v1/rooms hydrates problemMeta including collaborator access to Alice's private room problem title
    const createRoom = await aliceAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({
        title: "Shared Private Room",
        type: "practice",
        language: "python",
        problemId: String(alicePriv._id),
      })
      .expect(201);
    const roomSlug = createRoom.body.room.slug as string;

    await bobAgent
      .post(`/api/v1/rooms/${roomSlug}/join`)
      .set("X-Requested-With", "pairprep")
      .expect(200);

    const bobRooms = await bobAgent.get("/api/v1/rooms?limit=12").expect(200);
    const meta = bobRooms.body.problemMeta?.[String(alicePriv._id)];
    expect(meta).toEqual({
      title: "Alice Shared Secret Title",
      difficulty: "hard",
      slug: "alice-hub-private",
    });
    expect(JSON.stringify(bobRooms.body)).not.toContain("Secret statement");
  });
});
