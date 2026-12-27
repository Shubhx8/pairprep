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

async function seedBankProblems(problems: ReturnType<typeof loadBankProblemFiles>) {
  let seededProblems = 0;
  let seededTests = 0;
  for (const p of problems) {
    const saved = await problemRepo.upsertBankProblem({
      slug: p.slug,
      title: p.title,
      statementMd: p.statementMd,
      constraintsMd: p.constraintsMd,
      difficulty: p.difficulty,
      topics: p.topics,
      samples: p.samples,
      starterCode: p.starterCode,
      source: p.source,
      license: p.license,
      testCount: p.tests.length,
      hiddenTestCount: p.tests.filter((t) => t.isHidden).length,
    });
    seededTests += await problemTestRepo.replaceTestsForProblem(
      String(saved._id),
      p.tests
    );
    seededProblems++;
  }
  return { seededProblems, seededTests };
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
    const bank = loadBankProblemFiles();
    await seedBankProblems(bank);

    const resBank = await agent.get("/api/v1/problems").expect(200);
    expect(resBank.headers["cache-control"]).toBe("private, max-age=30");
    expect(resBank.body.items).toHaveLength(11);
    expect(resBank.body.nextCursor).toBeNull();

    const easyRes = await agent.get("/api/v1/problems?difficulty=easy").expect(200);
    expect(easyRes.body.items).toHaveLength(6);
    for (const item of easyRes.body.items) {
      expect(item.difficulty).toBe("easy");
      expect(item.ownerId).toBeUndefined();
      expect(item.statementMd).toBeUndefined();
    }

    const topicRes = await agent.get("/api/v1/problems?topic=sliding-window").expect(200);
    expect(topicRes.body.items).toHaveLength(2);

    // Hostile ReDoS / regex metacharacter query must not throw or match wildly
    const hostileRes = await agent
      .get("/api/v1/problems?q=" + encodeURIComponent("(a+)+$[.*"))
      .expect(200);
    expect(hostileRes.body.items).toEqual([]);

    // Cursor pagination over 11 problems with limit=3 -> 3 + 3 + 3 + 2, zero overlap
    const page1 = await agent.get("/api/v1/problems?limit=3").expect(200);
    expect(page1.body.items).toHaveLength(3);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await agent
      .get(`/api/v1/problems?limit=3&cursor=${page1.body.nextCursor}`)
      .expect(200);
    expect(page2.body.items).toHaveLength(3);
    expect(page2.body.nextCursor).toBeTruthy();

    const page3 = await agent
      .get(`/api/v1/problems?limit=3&cursor=${page2.body.nextCursor}`)
      .expect(200);
    expect(page3.body.items).toHaveLength(3);
    expect(page3.body.nextCursor).toBeTruthy();

    const page4 = await agent
      .get(`/api/v1/problems?limit=3&cursor=${page3.body.nextCursor}`)
      .expect(200);
    expect(page4.body.items).toHaveLength(2);
    expect(page4.body.nextCursor).toBeNull();

    const seenIds = new Set(
      [
        ...page1.body.items,
        ...page2.body.items,
        ...page3.body.items,
        ...page4.body.items,
      ].map((i: { id: string }) => i.id)
    );
    expect(seenIds.size).toBe(11);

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

  it("seeds all 11 bank problems (8 stdio + 3 function pilots) idempotently without duplicates", async () => {
    const bank = loadBankProblemFiles();
    const first = await seedBankProblems(bank);
    const second = await seedBankProblems(bank);

    expect(first).toEqual({ seededProblems: 11, seededTests: 216 });
    expect(second).toEqual({ seededProblems: 11, seededTests: 216 });
    expect(await ProblemModel.countDocuments({})).toBe(11);
    expect(await ProblemTestModel.countDocuments({})).toBe(216);
  });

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

      // Simulate user editing the document — next swap must preserve their code
      liveDoc.getText("code").insert(liveDoc.getText("code").length, "\n# user edit");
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
});
