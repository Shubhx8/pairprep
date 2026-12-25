import mongoose from "mongoose";
import {
  escapeRegexLiteral,
  type ProblemDifficulty,
  type ProblemListQuery,
  type ProblemSample,
  type ProblemStarterCode,
  type ProblemVisibility,
} from "@pairprep/shared/problems";
import { ProblemModel, type IProblem } from "../models/problems.js";

export interface UpsertBankProblemInput {
  slug: string;
  title: string;
  statementMd: string;
  constraintsMd: string;
  difficulty: ProblemDifficulty;
  topics: string[];
  samples: ProblemSample[];
  starterCode: ProblemStarterCode;
  source: string;
  license: string;
  testCount: number;
  hiddenTestCount: number;
}

export interface ListProblemsResult {
  items: IProblem[];
  nextCursor: string | null;
}

export class ProblemRepo {
  /**
   * Lists problems visible to the caller, enforcing strict visibility isolation:
   * - "bank": bank problems only
   * - "mine": private problems owned by callerUserId only
   * - "all": bank problems OR private problems owned by callerUserId
   */
  public async listProblems(
    query: ProblemListQuery,
    callerUserId: string
  ): Promise<ListProblemsResult> {
    const clauses: Record<string, unknown>[] = [];

    if (query.visibility === "bank") {
      clauses.push({ visibility: "bank" });
    } else if (query.visibility === "mine") {
      clauses.push({ visibility: "private", ownerId: callerUserId });
    } else {
      clauses.push({
        $or: [{ visibility: "bank" }, { visibility: "private", ownerId: callerUserId }],
      });
    }

    if (query.difficulty) {
      clauses.push({ difficulty: query.difficulty });
    }

    if (query.topic) {
      clauses.push({ topics: query.topic });
    }

    if (query.q && query.q.length > 0) {
      const literal = new RegExp(escapeRegexLiteral(query.q), "i");
      clauses.push({
        $or: [{ title: literal }, { slug: literal }, { topics: literal }],
      });
    }

    if (query.cursor && mongoose.Types.ObjectId.isValid(query.cursor)) {
      clauses.push({ _id: { $gt: new mongoose.Types.ObjectId(query.cursor) } });
    }

    const filter: Record<string, unknown> =
      clauses.length === 1 ? clauses[0]! : { $and: clauses };

    const docs = await ProblemModel.find(filter)
      .select("-ownerId")
      .sort({ _id: 1 })
      .limit(query.limit + 1)
      .exec();

    const hasMore = docs.length > query.limit;
    const items = hasMore ? docs.slice(0, query.limit) : docs;
    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? String(lastItem._id) : null;

    return { items, nextCursor };
  }

  /**
   * Resolves a problem by 24-hex ObjectId or slug if readable by callerUserId.
   * Returns null for missing problems OR private problems owned by someone else
   * (zero existence leak).
   */
  public async findReadableByIdOrSlug(
    idOrSlug: string,
    callerUserId: string
  ): Promise<IProblem | null> {
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(idOrSlug);
    const identityClause: Record<string, unknown> = isObjectId
      ? { $or: [{ _id: idOrSlug }, { slug: idOrSlug }] }
      : { slug: idOrSlug };

    return ProblemModel.findOne({
      $and: [
        identityClause,
        {
          $or: [{ visibility: "bank" }, { visibility: "private", ownerId: callerUserId }],
        },
      ],
    })
      .select("-ownerId")
      .exec();
  }

  /**
   * SERVER / JUDGE ONLY — resolves minimal problem metadata by ObjectId without
   * enforcing caller ownership so an interview candidate can submit against the
   * interviewer's attached private custom problem.
   */
  public async findMetadataByIdForJudge(problemId: string): Promise<{
    _id: unknown;
    visibility: ProblemVisibility;
    ownerId: string | null;
    testCount: number;
    hiddenTestCount: number;
  } | null> {
    if (!mongoose.isValidObjectId(problemId)) {
      return null;
    }
    return ProblemModel.findById(problemId)
      .select("visibility ownerId testCount hiddenTestCount")
      .lean<{
        _id: unknown;
        visibility: ProblemVisibility;
        ownerId: string | null;
        testCount: number;
        hiddenTestCount: number;
      } | null>()
      .exec();
  }

  /**
   * Idempotently upserts a bank problem by slug (ownerId: null, visibility: "bank").
   */
  public async upsertBankProblem(input: UpsertBankProblemInput): Promise<IProblem> {
    const visibility: ProblemVisibility = "bank";
    return ProblemModel.findOneAndUpdate(
      { slug: input.slug },
      {
        $set: {
          title: input.title,
          statementMd: input.statementMd,
          constraintsMd: input.constraintsMd,
          difficulty: input.difficulty,
          topics: input.topics,
          samples: input.samples,
          starterCode: input.starterCode,
          source: input.source,
          license: input.license,
          ownerId: null,
          visibility,
          testCount: input.testCount,
          hiddenTestCount: input.hiddenTestCount,
        },
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    ).exec();
  }
}

export const problemRepo = new ProblemRepo();
