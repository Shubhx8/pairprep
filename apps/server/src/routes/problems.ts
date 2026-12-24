import { Router, Request, Response, NextFunction } from "express";
import {
  ProblemListQuerySchema,
  ProblemListResponseSchema,
  toProblemDetailDto,
  toProblemSummaryDto,
} from "@pairprep/shared/problems";
import { requireUser } from "../middleware/identity.js";
import { problemRepo } from "../repos/problemRepo.js";

/**
 * PRD §7.2 (PB-1, PB-2), §13.1 & T18: Read-only problem bank API.
 *
 * SECURITY INVARIANT (INT-5):
 * This router intentionally does NOT import `ProblemTestModel` or `problemTestRepo`.
 * Hidden test inputs/expected outputs and reference solutions can never be read here.
 */
export const problemsRouter = Router();

// Signed-in users only (rejects anonymous callers and guests with 401 UNAUTHORIZED)
problemsRouter.use(requireUser);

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
