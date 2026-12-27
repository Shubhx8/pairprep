import crypto from "node:crypto";
import mongoose from "mongoose";
import type {
  ExecutionMode,
  JudgeCompareMode,
  JudgeValueType,
  ProblemParamMeta,
} from "@pairprep/shared/judge";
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
  executionMode?: ExecutionMode;
  entrypoint?: string;
  paramMeta?: ProblemParamMeta[];
  returnType?: JudgeValueType;
  mutateParamIndex?: number;
  compareMode?: JudgeCompareMode;
  source: string;
  license: string;
  testCount: number;
  hiddenTestCount: number;
}

export interface CreateCustomProblemInput {
  ownerId: string;
  title: string;
  statementMd: string;
  constraintsMd: string;
  difficulty: ProblemDifficulty;
  topics: string[];
  samples: ProblemSample[];
  starterCode: ProblemStarterCode;
  testCount: number;
  hiddenTestCount: number;
}

function slugifyProblemTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug.length >= 2 ? slug : "custom-problem";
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
    executionMode?: ExecutionMode;
    entrypoint?: string;
    paramMeta?: ProblemParamMeta[];
    returnType?: JudgeValueType;
    mutateParamIndex?: number;
    compareMode?: JudgeCompareMode;
  } | null> {
    if (!mongoose.isValidObjectId(problemId)) {
      return null;
    }
    return ProblemModel.findById(problemId)
      .select(
        "visibility ownerId testCount hiddenTestCount executionMode entrypoint paramMeta returnType mutateParamIndex compareMode"
      )
      .lean<{
        _id: unknown;
        visibility: ProblemVisibility;
        ownerId: string | null;
        testCount: number;
        hiddenTestCount: number;
        executionMode?: ExecutionMode;
        entrypoint?: string;
        paramMeta?: ProblemParamMeta[];
        returnType?: JudgeValueType;
        mutateParamIndex?: number;
        compareMode?: JudgeCompareMode;
      } | null>()
      .exec();
  }

  /**
   * SERVER / ROOM-MEMBER ONLY — resolves full problem detail by ObjectId without
   * checking caller ownership so room members (including guest candidates) can
   * view an interviewer's attached private PB-4 problem. Callers MUST verify
   * room membership first and NEVER expose `problem_tests`.
   */
  public async findDetailByIdForRoom(problemId: string): Promise<IProblem | null> {
    if (!mongoose.isValidObjectId(problemId)) {
      return null;
    }
    return ProblemModel.findById(problemId).select("-ownerId").exec();
  }

  public async countCustomByOwner(ownerId: string): Promise<number> {
    return ProblemModel.countDocuments({ visibility: "private", ownerId }).exec();
  }

  /**
   * Creates a private custom problem (PB-4) with a collision-safe unique slug
   * (up to 3 retries on MongoDB E11000 duplicate slug errors).
   */
  public async createCustomProblem(input: CreateCustomProblemInput): Promise<IProblem> {
    const base = slugifyProblemTitle(input.title);
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const suffix = crypto.randomBytes(4).toString("hex");
      const slug = `${base}-${suffix}`;
      try {
        return await ProblemModel.create({
          slug,
          title: input.title,
          statementMd: input.statementMd,
          constraintsMd: input.constraintsMd,
          difficulty: input.difficulty,
          topics: input.topics,
          samples: input.samples,
          starterCode: input.starterCode,
          source: "custom",
          license: "user-provided",
          ownerId: input.ownerId,
          visibility: "private",
          testCount: input.testCount,
          hiddenTestCount: input.hiddenTestCount,
        });
      } catch (err: unknown) {
        if (
          typeof err === "object" &&
          err !== null &&
          (err as { code?: number }).code === 11000 &&
          attempt < maxRetries
        ) {
          continue;
        }
        throw err;
      }
    }

    throw new Error("Failed to generate a unique custom problem slug after retries");
  }

  /**
   * Atomically deletes a private custom problem owned by ownerId (zero existence leak).
   */
  public async deleteCustomByIdAndOwner(
    problemId: string,
    ownerId: string
  ): Promise<IProblem | null> {
    if (!mongoose.isValidObjectId(problemId)) {
      return null;
    }
    return ProblemModel.findOneAndDelete({
      _id: problemId,
      visibility: "private",
      ownerId,
    }).exec();
  }

  /**
   * Idempotently upserts a bank problem by slug (ownerId: null, visibility: "bank").
   */
  public async upsertBankProblem(input: UpsertBankProblemInput): Promise<IProblem> {
    const visibility: ProblemVisibility = "bank";
    const setFields: Record<string, unknown> = {
      title: input.title,
      statementMd: input.statementMd,
      constraintsMd: input.constraintsMd,
      difficulty: input.difficulty,
      topics: input.topics,
      samples: input.samples,
      starterCode: input.starterCode,
      executionMode: input.executionMode ?? "stdio",
      compareMode: input.compareMode ?? "exact",
      source: input.source,
      license: input.license,
      ownerId: null,
      visibility,
      testCount: input.testCount,
      hiddenTestCount: input.hiddenTestCount,
    };
    const unsetFields: Record<string, string> = {};
    if (input.entrypoint !== undefined) setFields["entrypoint"] = input.entrypoint;
    else unsetFields["entrypoint"] = "";
    if (input.paramMeta !== undefined) setFields["paramMeta"] = input.paramMeta;
    else unsetFields["paramMeta"] = "";
    if (input.returnType !== undefined) setFields["returnType"] = input.returnType;
    else unsetFields["returnType"] = "";
    if (input.mutateParamIndex !== undefined)
      setFields["mutateParamIndex"] = input.mutateParamIndex;
    else unsetFields["mutateParamIndex"] = "";

    const update: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length > 0) {
      update["$unset"] = unsetFields;
    }

    return ProblemModel.findOneAndUpdate({ slug: input.slug }, update, {
      upsert: true,
      returnDocument: "after",
      setDefaultsOnInsert: true,
    }).exec();
  }
}

export const problemRepo = new ProblemRepo();
