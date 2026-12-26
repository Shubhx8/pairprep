import mongoose from "mongoose";
import {
  JUDGED_BY_VERSION,
  sanitizeCompileStderr,
  truncateHiddenDetailsForStorage,
  truncateSampleDetailsForStorage,
  type JudgeTestVerdict,
  type SubmissionDetailEntry,
} from "@pairprep/shared/submissions";
import {
  SubmissionModel,
  type ISubmission,
  type ISubmissionPerTest,
  type ISubmissionSnapshotRef,
} from "../models/submissions.js";

export interface CreateQueuedSubmissionInput {
  roomId: string;
  problemId: string;
  userId: string;
  submittedBy: { id: string; displayName: string; type: "user" | "guest" };
  language: "python" | "cpp" | "javascript";
  codeHash: string;
  snapshotRef?: ISubmissionSnapshotRef;
  idempotencyKey?: string;
  idempotencyStartedAt?: Date;
  totalTests: number;
  queuePosition: number;
}

export interface FinishSubmissionInput {
  verdictSummary: JudgeTestVerdict;
  passedTests: number;
  totalTests: number;
  compileStderr?: string | null;
  totalDurationMs: number;
  compileDurationMs?: number;
  perTest: ISubmissionPerTest[];
  sampleDetails: SubmissionDetailEntry[];
  hiddenDetails?: SubmissionDetailEntry[];
  /** Only persist hiddenDetails when room.type === "interview" (INT-5). */
  persistHiddenDetails: boolean;
  finishedAt: Date;
}

export interface ListSubmissionsOptions {
  limit: number;
  cursor?: string;
  includeHiddenDetails: boolean;
}

export class SubmissionRepo {
  public async createQueued(input: CreateQueuedSubmissionInput): Promise<ISubmission> {
    const doc = new SubmissionModel({
      roomId: input.roomId,
      problemId: input.problemId,
      userId: input.userId,
      submittedBy: input.submittedBy,
      language: input.language,
      codeHash: input.codeHash,
      ...(input.snapshotRef ? { snapshotRef: input.snapshotRef } : {}),
      ...(input.idempotencyKey && input.idempotencyStartedAt
        ? {
            idempotencyKey: input.idempotencyKey,
            idempotencyStartedAt: input.idempotencyStartedAt,
          }
        : {}),
      status: "queued",
      queuePosition: input.queuePosition,
      totalTests: input.totalTests,
      passedTests: 0,
      verdictSummary: null,
      compileStderr: null,
      totalDurationMs: null,
      perTest: [],
      sampleDetails: [],
      judgedBy: JUDGED_BY_VERSION,
      ts: new Date(),
      finishedAt: null,
    });
    return doc.save();
  }

  public async findByLease(
    roomId: string,
    userId: string,
    idempotencyKey: string,
    idempotencyStartedAt: Date
  ): Promise<ISubmission | null> {
    return SubmissionModel.findOne({
      roomId,
      userId,
      idempotencyKey,
      idempotencyStartedAt,
    }).exec();
  }

  public async updateQueuePosition(
    submissionId: string,
    queuePosition: number
  ): Promise<void> {
    if (!mongoose.isValidObjectId(submissionId)) return;
    await SubmissionModel.updateOne(
      { _id: submissionId, status: "queued" },
      { $set: { queuePosition } }
    ).exec();
  }

  public async markStarted(submissionId: string): Promise<ISubmission | null> {
    if (!mongoose.isValidObjectId(submissionId)) return null;
    return SubmissionModel.findOneAndUpdate(
      { _id: submissionId, status: "queued" },
      { $set: { status: "running", queuePosition: null } },
      { returnDocument: "after" }
    ).exec();
  }

  public async markFinished(
    submissionId: string,
    input: FinishSubmissionInput
  ): Promise<ISubmission | null> {
    if (!mongoose.isValidObjectId(submissionId)) return null;

    const verdictsByIndex = new Map<number, JudgeTestVerdict>();
    for (const t of input.perTest) {
      verdictsByIndex.set(t.index, t.verdict);
    }

    const safeSampleDetails = truncateSampleDetailsForStorage(input.sampleDetails);
    const safeCompileStderr =
      typeof input.compileStderr === "string"
        ? sanitizeCompileStderr(input.compileStderr)
        : null;

    const setFields: Record<string, unknown> = {
      status: "finished",
      queuePosition: null,
      verdictSummary: input.verdictSummary,
      passedTests: input.passedTests,
      totalTests: input.totalTests,
      compileStderr: safeCompileStderr,
      totalDurationMs: input.totalDurationMs,
      perTest: input.perTest,
      sampleDetails: safeSampleDetails,
      finishedAt: input.finishedAt,
    };

    if (input.compileDurationMs !== undefined) {
      setFields["compileDurationMs"] = input.compileDurationMs;
    }

    if (input.persistHiddenDetails && input.hiddenDetails) {
      setFields["hiddenDetails"] = truncateHiddenDetailsForStorage(
        input.hiddenDetails,
        verdictsByIndex
      );
    }

    const query = SubmissionModel.findOneAndUpdate(
      { _id: submissionId, status: { $ne: "finished" } },
      { $set: setFields },
      { returnDocument: "after" }
    );
    if (input.persistHiddenDetails) {
      query.select("+hiddenDetails");
    }
    return query.exec();
  }

  public async findById(
    submissionId: string,
    options: { includeHiddenDetails: boolean }
  ): Promise<ISubmission | null> {
    if (!mongoose.isValidObjectId(submissionId)) return null;
    const query = SubmissionModel.findById(submissionId);
    if (options.includeHiddenDetails) {
      query.select("+hiddenDetails");
    }
    return query.lean<ISubmission | null>().exec();
  }

  /**
   * Lists submissions for a room paginated strictly by `{ _id: -1 }` (newest first).
   */
  public async listByRoom(
    roomId: string,
    options: ListSubmissionsOptions
  ): Promise<{ items: ISubmission[]; nextCursor: string | null }> {
    const filter: Record<string, unknown> = { roomId };
    if (options.cursor && mongoose.isValidObjectId(options.cursor)) {
      filter["_id"] = { $lt: new mongoose.Types.ObjectId(options.cursor) };
    }

    const query = SubmissionModel.find(filter)
      .sort({ _id: -1 })
      .limit(options.limit + 1);
    if (options.includeHiddenDetails) {
      query.select("+hiddenDetails");
    }

    const docs = await query.lean<ISubmission[]>().exec();
    const hasMore = docs.length > options.limit;
    const items = hasMore ? docs.slice(0, options.limit) : docs;
    const last = items[items.length - 1];
    const nextCursor = hasMore && last ? String(last._id) : null;

    return { items, nextCursor };
  }

  public async deleteById(submissionId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(submissionId)) return false;
    const res = await SubmissionModel.deleteOne({ _id: submissionId }).exec();
    return (res.deletedCount ?? 0) > 0;
  }

  public async deleteByRoom(roomId: string): Promise<number> {
    const res = await SubmissionModel.deleteMany({ roomId }).exec();
    return res.deletedCount ?? 0;
  }
}

export const submissionRepo = new SubmissionRepo();
