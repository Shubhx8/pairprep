import { ProblemTestModel, type IProblemTest } from "../models/problem_tests.js";

export interface ProblemTestWriteInput {
  order: number;
  input: string;
  expected: string;
  isHidden: boolean;
  timeLimitMs: number;
}

export type LeanProblemTest = Pick<
  IProblemTest,
  "problemId" | "input" | "expected" | "isHidden" | "timeLimitMs" | "order"
> & { _id: unknown };

/**
 * PRD §12, INT-5 & T18: Repository for the SERVER-ONLY `problem_tests` collection.
 *
 * SECURITY BOUNDARY:
 * - Public/candidate-facing routes (such as `routes/problems.ts` GET endpoints) must NEVER
 *   import this repository or call `findAllTestsForJudge()`.
 * - `findVisibleSampleTests()` filters strictly to `isHidden: false`.
 * - `findAllTestsForJudge()` may ONLY be invoked by server-side judging (`T19`) and
 *   seeding/validation tooling.
 */
export class ProblemTestRepo {
  /**
   * Returns ONLY visible sample tests (`isHidden: false`), sorted by `order`.
   */
  public async findVisibleSampleTests(problemId: string): Promise<LeanProblemTest[]> {
    return ProblemTestModel.find({ problemId, isHidden: false })
      .sort({ order: 1 })
      .lean<LeanProblemTest[]>()
      .exec();
  }

  /**
   * SERVER / JUDGE ONLY — returns ALL tests including `isHidden: true`, sorted by `order`.
   * Never serialize the result of this method directly into any candidate HTTP or WS payload.
   */
  public async findAllTestsForJudge(problemId: string): Promise<LeanProblemTest[]> {
    return ProblemTestModel.find({ problemId })
      .sort({ order: 1 })
      .lean<LeanProblemTest[]>()
      .exec();
  }

  /**
   * Idempotently replaces the full ordered test suite for a problem in a single
   * ordered `bulkWrite` (upserts first so valid tests stay intact if interrupted,
   * then deletes stale orders).
   */
  public async replaceTestsForProblem(
    problemId: string,
    tests: ProblemTestWriteInput[]
  ): Promise<number> {
    const validOrders = tests.map((t) => t.order);
    const ops = [
      ...tests.map((test) => ({
        updateOne: {
          filter: { problemId, order: test.order },
          update: {
            $set: {
              input: test.input,
              expected: test.expected,
              isHidden: test.isHidden,
              timeLimitMs: test.timeLimitMs,
            },
            $setOnInsert: {
              problemId,
              order: test.order,
            },
          },
          upsert: true,
        },
      })),
      {
        deleteMany: {
          filter: {
            problemId,
            order: { $nin: validOrders },
          },
        },
      },
    ];

    await ProblemTestModel.bulkWrite(ops, { ordered: true });
    return tests.length;
  }

  /**
   * Deletes all tests belonging to a problem (used on custom problem deletion in T21).
   */
  public async deleteByProblemId(problemId: string): Promise<number> {
    const res = await ProblemTestModel.deleteMany({ problemId }).exec();
    return res.deletedCount || 0;
  }
}

export const problemTestRepo = new ProblemTestRepo();
