import mongoose, { Schema, Document, Model } from "mongoose";
import {
  PROBLEM_TEST_TIME_LIMIT_DEFAULT_MS,
  PROBLEM_TEST_TIME_LIMIT_MAX_MS,
  PROBLEM_TEST_TIME_LIMIT_MIN_MS,
} from "@pairprep/shared/problems";

/**
 * PRD §12, INT-5 & T18: SERVER-ONLY test case collection.
 * NEVER import or serialize hidden tests from any candidate-facing or problem-bank read route.
 */
export interface IProblemTest extends Document {
  id: string;
  problemId: string;
  input: string;
  expected: string;
  isHidden: boolean;
  timeLimitMs: number;
  order: number;
}

const ProblemTestSchema = new Schema<IProblemTest>(
  {
    problemId: { type: String, required: true },
    input: { type: String, required: true },
    expected: { type: String, required: true },
    isHidden: { type: Boolean, required: true, default: false },
    timeLimitMs: {
      type: Number,
      required: true,
      min: PROBLEM_TEST_TIME_LIMIT_MIN_MS,
      max: PROBLEM_TEST_TIME_LIMIT_MAX_MS,
      default: PROBLEM_TEST_TIME_LIMIT_DEFAULT_MS,
    },
    order: { type: Number, required: true, min: 0 },
  },
  { collection: "problem_tests" }
);

// Unique test order per problem + fast lookup for visible samples vs judge runs
ProblemTestSchema.index({ problemId: 1, order: 1 }, { unique: true });
ProblemTestSchema.index({ problemId: 1, isHidden: 1, order: 1 });

export const ProblemTestModel: Model<IProblemTest> =
  (mongoose.models.ProblemTest as Model<IProblemTest>) ||
  mongoose.model<IProblemTest>("ProblemTest", ProblemTestSchema);
