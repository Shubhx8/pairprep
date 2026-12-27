import { Router, Request, Response, NextFunction } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import {
  CreateCustomProblemRequestSchema,
  PROBLEM_CONSTRAINTS_MAX_BYTES,
  PROBLEM_MAX_CUSTOM_COMBINED_TEST_BYTES,
  PROBLEM_MAX_CUSTOM_PER_USER,
  PROBLEM_MAX_CUSTOM_SAMPLES,
  PROBLEM_SAMPLE_FIELD_MAX_BYTES,
  PROBLEM_STARTER_CODE_MAX_BYTES,
  PROBLEM_STATEMENT_MAX_BYTES,
  PROBLEM_TEST_FIELD_MAX_BYTES,
  ProblemCatalogResponseSchema,
  ProblemDifficultySchema,
  ProblemFacetsResponseSchema,
  ProblemListQuerySchema,
  ProblemListResponseSchema,
  ProblemTopicSchema,
  ProblemTrackSchema,
  ProblemVisibilityFilterSchema,
  toProblemDetailDto,
  toProblemSummaryDto,
} from "@pairprep/shared/problems";
import { requireUser } from "../middleware/identity.js";
import { SubmissionModel } from "../models/submissions.js";
import { problemRepo } from "../repos/problemRepo.js";
import { problemTestRepo } from "../repos/problemTestRepo.js";
import { userRepo } from "../repos/userRepo.js";

const CatalogFacetsQuerySchema = z
  .object({
    visibility: ProblemVisibilityFilterSchema.default("all"),
    track: ProblemTrackSchema.optional(),
  })
  .strict();

const RandomProblemQuerySchema = z
  .object({
    visibility: ProblemVisibilityFilterSchema.default("all"),
    track: ProblemTrackSchema.optional(),
    difficulty: ProblemDifficultySchema.optional(),
    topic: ProblemTopicSchema.optional(),
    excludeSolved: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
  })
  .strict();

/**
 * PRD §7.2 (PB-1, PB-2, PB-4), §13.1, T18 & T21: Problem bank & custom problem API.
 *
 * SECURITY INVARIANT (INT-5):
 * All GET endpoints in this router NEVER read `problem_tests`.
 * `problemTestRepo` is invoked strictly by POST (writing caller's own custom tests)
 * and DELETE (cascading caller's own private problem deletion).
 */
export const problemsRouter = Router();

// Signed-in users only (rejects anonymous callers and guests with 401 UNAUTHORIZED)
problemsRouter.use(requireUser);

const customProblemLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 20,
  keyGenerator: (req: Request) =>
    req.principal?.id || ipKeyGenerator(req.ip || "127.0.0.1"),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: Request, res: Response) => {
    setNoStore(res);
    if (!res.getHeader("Retry-After")) {
      const reqWithRateLimit = req as Request & { rateLimit?: { resetTime?: Date } };
      const resetTime = reqWithRateLimit.rateLimit?.resetTime;
      const retryAfter = resetTime
        ? Math.ceil((resetTime.getTime() - Date.now()) / 1000)
        : 3600;
      res.setHeader("Retry-After", String(Math.max(1, retryAfter)));
    }
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many custom problem requests, please try again later",
        requestId: getRequestId(req, res),
      },
    });
  },
});

const DEFAULT_CUSTOM_STARTER_CODE = {
  python:
    'import sys\n\ndef solve():\n    data = sys.stdin.read()\n    # Write your solution here\n\nif __name__ == "__main__":\n    solve()\n',
  cpp: "#include <iostream>\n#include <string>\n\nint main() {\n    std::ios::sync_with_stdio(false);\n    std::cin.tie(nullptr);\n    // Write your solution here\n    return 0;\n}\n",
  javascript:
    '"use strict";\nconst fs = require("fs");\nconst input = fs.readFileSync(0, "utf8");\n// Write your solution here\n',
} as const;

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;
const SLUG_RE = /^[a-z0-9-]+$/;

function getParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] || "";
  return param || "";
}

function getRequestId(req: Request, res: Response): string {
  return (
    (res.getHeader("X-Request-Id") as string) ||
    (req.headers["x-request-id"] as string) ||
    ""
  );
}

function setNoStore(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
}

function setBankCache(res: Response): void {
  res.setHeader("Cache-Control", "private, max-age=30");
}

/**
 * GET /api/v1/problems
 * Lists problems filtered by difficulty, topic, ReDoS-safe q, and visibility.
 */
problemsRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  const parseResult = ProblemListQuerySchema.safeParse(req.query);
  if (!parseResult.success) {
    setNoStore(res);
    const message = parseResult.error.issues
      .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message,
        requestId: getRequestId(req, res),
      },
    });
    return;
  }

  const query = parseResult.data;

  try {
    const { items, nextCursor } = await problemRepo.listProblems(
      query,
      req.principal!.id
    );
    const payload = ProblemListResponseSchema.parse({
      items: items.map((doc) => toProblemSummaryDto(doc)),
      nextCursor,
    });

    if (query.visibility === "bank") {
      setBankCache(res);
    } else {
      setNoStore(res);
    }
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/problems/catalog
 * Lightweight summary catalog (<= 250 readable rows, zero heavy fields, no-store).
 * Registered BEFORE /:idOrSlug so "catalog" is never parsed as a slug.
 */
problemsRouter.get(
  "/catalog",
  async (req: Request, res: Response, next: NextFunction) => {
    setNoStore(res);
    const parseResult = CatalogFacetsQuerySchema.safeParse(req.query);
    if (!parseResult.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: parseResult.error.issues.map((i) => i.message).join("; "),
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    try {
      const items = await problemRepo.getCatalog(parseResult.data, req.principal!.id);
      res.json(ProblemCatalogResponseSchema.parse({ items }));
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/problems/facets
 * Scope-intersected solved/saved/difficulty/category/topic counts (no-store).
 * Registered BEFORE /:idOrSlug so "facets" is never parsed as a slug.
 */
problemsRouter.get("/facets", async (req: Request, res: Response, next: NextFunction) => {
  setNoStore(res);
  const parseResult = CatalogFacetsQuerySchema.safeParse(req.query);
  if (!parseResult.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: parseResult.error.issues.map((i) => i.message).join("; "),
        requestId: getRequestId(req, res),
      },
    });
    return;
  }

  const userId = req.principal!.id;
  try {
    const [solvedRaw, savedIds] = await Promise.all([
      SubmissionModel.distinct("problemId", {
        userId,
        verdictSummary: "Accepted",
      }).exec(),
      userRepo.getSavedProblemIds(userId),
    ]);
    const facets = await problemRepo.getProblemFacets(
      parseResult.data,
      userId,
      solvedRaw.map((id) => String(id)),
      savedIds
    );
    res.json(ProblemFacetsResponseSchema.parse(facets));
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/problems/random
 * Returns a single random readable problem matching optional filters ($sample, no-store).
 * Registered BEFORE /:idOrSlug so "random" is never parsed as a slug.
 */
problemsRouter.get("/random", async (req: Request, res: Response, next: NextFunction) => {
  setNoStore(res);
  const parseResult = RandomProblemQuerySchema.safeParse(req.query);
  if (!parseResult.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: parseResult.error.issues.map((i) => i.message).join("; "),
        requestId: getRequestId(req, res),
      },
    });
    return;
  }

  const userId = req.principal!.id;
  const q = parseResult.data;
  try {
    const excludeIds = q.excludeSolved
      ? (
          await SubmissionModel.distinct("problemId", {
            userId,
            verdictSummary: "Accepted",
          }).exec()
        ).map((id) => String(id))
      : undefined;

    let pick = await problemRepo.findRandomReadable(
      {
        visibility: q.visibility,
        track: q.track,
        difficulty: q.difficulty,
        topic: q.topic,
        excludeIds,
      },
      userId
    );

    // Fallback to including solved problems if user solved the entire filtered pool
    if (!pick && q.excludeSolved) {
      pick = await problemRepo.findRandomReadable(
        {
          visibility: q.visibility,
          track: q.track,
          difficulty: q.difficulty,
          topic: q.topic,
        },
        userId
      );
    }

    if (!pick) {
      res.status(404).json({
        error: {
          code: "PROBLEM_NOT_FOUND",
          message: "No matching problem found",
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    res.json(toProblemSummaryDto(pick));
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/problems/:idOrSlug
 * Returns full problem detail (statement, constraints, visible samples, starterCode).
 * Private problems return 404 to non-owners (zero existence leak, zero slug reflection).
 */
problemsRouter.get(
  "/:idOrSlug",
  async (req: Request, res: Response, next: NextFunction) => {
    const idOrSlug = getParam(req.params["idOrSlug"]);

    if (
      !idOrSlug ||
      idOrSlug.length > 80 ||
      (!OBJECT_ID_RE.test(idOrSlug) && !SLUG_RE.test(idOrSlug))
    ) {
      setNoStore(res);
      res.status(404).json({
        error: {
          code: "PROBLEM_NOT_FOUND",
          message: "Problem not found",
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    try {
      const problem = await problemRepo.findReadableByIdOrSlug(
        idOrSlug,
        req.principal!.id
      );

      if (!problem) {
        setNoStore(res);
        res.status(404).json({
          error: {
            code: "PROBLEM_NOT_FOUND",
            message: "Problem not found",
            requestId: getRequestId(req, res),
          },
        });
        return;
      }

      const dto = toProblemDetailDto(problem);

      if (problem.visibility === "bank") {
        setBankCache(res);
      } else {
        setNoStore(res);
      }

      res.json(dto);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/problems (PB-4)
 * Creates a private custom problem owned by the signed-in user with validated
 * UTF-8 byte caps, >= 1 visible sample test, and max 20 custom problems per user.
 */
problemsRouter.post(
  "/",
  customProblemLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    setNoStore(res);
    const parseResult = CreateCustomProblemRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      const message = parseResult.error.issues
        .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
        .join("; ");
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message,
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    const input = parseResult.data;

    // Explicit UTF-8 Buffer.byteLength enforcement (never JS string .length)
    if (
      Buffer.byteLength(input.statementMd, "utf8") > PROBLEM_STATEMENT_MAX_BYTES ||
      Buffer.byteLength(input.constraintsMd, "utf8") > PROBLEM_CONSTRAINTS_MAX_BYTES
    ) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Problem statement or constraints exceed UTF-8 byte limit",
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    const starterCode = {
      python:
        input.starterCode?.python && input.starterCode.python.length > 0
          ? input.starterCode.python
          : DEFAULT_CUSTOM_STARTER_CODE.python,
      cpp:
        input.starterCode?.cpp && input.starterCode.cpp.length > 0
          ? input.starterCode.cpp
          : DEFAULT_CUSTOM_STARTER_CODE.cpp,
      javascript:
        input.starterCode?.javascript && input.starterCode.javascript.length > 0
          ? input.starterCode.javascript
          : DEFAULT_CUSTOM_STARTER_CODE.javascript,
    };

    if (
      Buffer.byteLength(starterCode.python, "utf8") > PROBLEM_STARTER_CODE_MAX_BYTES ||
      Buffer.byteLength(starterCode.cpp, "utf8") > PROBLEM_STARTER_CODE_MAX_BYTES ||
      Buffer.byteLength(starterCode.javascript, "utf8") > PROBLEM_STARTER_CODE_MAX_BYTES
    ) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: `Starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    let combinedTestBytes = 0;
    const visibleTests = input.tests.filter((t) => !t.isHidden);
    if (visibleTests.length < 1) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "At least 1 visible sample test (isHidden: false) is required",
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    for (const t of input.tests) {
      const inBytes = Buffer.byteLength(t.input, "utf8");
      const expBytes = Buffer.byteLength(t.expected, "utf8");
      if (
        inBytes > PROBLEM_TEST_FIELD_MAX_BYTES ||
        expBytes > PROBLEM_TEST_FIELD_MAX_BYTES
      ) {
        res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            message: `Each test field must not exceed ${PROBLEM_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
            requestId: getRequestId(req, res),
          },
        });
        return;
      }
      combinedTestBytes += inBytes + expBytes;
    }

    if (combinedTestBytes > PROBLEM_MAX_CUSTOM_COMBINED_TEST_BYTES) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: `Combined test cases must not exceed ${PROBLEM_MAX_CUSTOM_COMBINED_TEST_BYTES} UTF-8 bytes`,
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    const samples = visibleTests.slice(0, PROBLEM_MAX_CUSTOM_SAMPLES).map((t) => ({
      input: t.input,
      expected: t.expected,
    }));
    for (const s of samples) {
      if (
        Buffer.byteLength(s.input, "utf8") > PROBLEM_SAMPLE_FIELD_MAX_BYTES ||
        Buffer.byteLength(s.expected, "utf8") > PROBLEM_SAMPLE_FIELD_MAX_BYTES
      ) {
        res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            message: `Visible sample tests must not exceed ${PROBLEM_SAMPLE_FIELD_MAX_BYTES} UTF-8 bytes`,
            requestId: getRequestId(req, res),
          },
        });
        return;
      }
    }

    const ownerId = req.principal!.id;
    try {
      const existingCount = await problemRepo.countCustomByOwner(ownerId);
      if (existingCount >= PROBLEM_MAX_CUSTOM_PER_USER) {
        res.status(409).json({
          error: {
            code: "CUSTOM_PROBLEM_LIMIT_EXCEEDED",
            message: `You can keep up to ${PROBLEM_MAX_CUSTOM_PER_USER} custom problems`,
            requestId: getRequestId(req, res),
          },
        });
        return;
      }

      const hiddenTestCount = input.tests.filter((t) => t.isHidden).length;
      const created = await problemRepo.createCustomProblem({
        ownerId,
        title: input.title,
        statementMd: input.statementMd,
        constraintsMd: input.constraintsMd,
        difficulty: input.difficulty,
        topics: input.topics,
        samples,
        starterCode,
        testCount: input.tests.length,
        hiddenTestCount,
      });

      const problemId = String(created._id);
      try {
        await problemTestRepo.replaceTestsForProblem(
          problemId,
          input.tests.map((t, idx) => ({
            order: idx,
            input: t.input,
            expected: t.expected,
            isHidden: t.isHidden,
            timeLimitMs: t.timeLimitMs,
          }))
        );
      } catch (testErr) {
        await problemRepo.deleteCustomByIdAndOwner(problemId, ownerId);
        throw testErr;
      }

      res.status(201).json(toProblemDetailDto(created));
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/problems/:id (PB-4)
 * Owner-only atomic deletion of a private custom problem + its tests.
 * Returns 404 for missing, bank, or non-owned problems (zero existence leak).
 */
problemsRouter.delete("/:id", async (req: Request, res: Response, next: NextFunction) => {
  setNoStore(res);
  const id = getParam(req.params["id"]);
  if (!OBJECT_ID_RE.test(id)) {
    res.status(404).json({
      error: {
        code: "PROBLEM_NOT_FOUND",
        message: "Problem not found",
        requestId: getRequestId(req, res),
      },
    });
    return;
  }

  try {
    const deleted = await problemRepo.deleteCustomByIdAndOwner(id, req.principal!.id);
    if (!deleted) {
      res.status(404).json({
        error: {
          code: "PROBLEM_NOT_FOUND",
          message: "Problem not found",
          requestId: getRequestId(req, res),
        },
      });
      return;
    }

    await problemTestRepo.deleteByProblemId(String(deleted._id));
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});
