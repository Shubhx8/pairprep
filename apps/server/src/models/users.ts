import mongoose, { Schema, Document, Model } from "mongoose";
import type { UserSettings } from "@pairprep/shared";

export interface IUser extends Document {
  id: string;
  provider: "google" | "github";
  providerId: string;
  displayName: string;
  avatarUrl?: string;
  email: string | null;
  role: "user" | "owner-admin";
  createdAt: Date;
  lastLoginAt?: Date;
  disabled: boolean;
  settings?: UserSettings;
  savedProblemIds?: string[];
}

const UserSchema = new Schema<IUser>(
  {
    provider: { type: String, enum: ["google", "github"], required: true },
    providerId: { type: String, required: true },
    displayName: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (v: string) => [...v].length <= 40,
        message: "displayName must not exceed 40 characters",
      },
    },
    avatarUrl: { type: String },
    email: { type: String, default: null, lowercase: true, trim: true },
    role: { type: String, enum: ["user", "owner-admin"], default: "user" },
    createdAt: { type: Date, default: Date.now },
    lastLoginAt: { type: Date },
    disabled: { type: Boolean, default: false },
    settings: { type: Schema.Types.Mixed, required: false },
    savedProblemIds: { type: [String], default: [] },
  },
  { collection: "users" }
);

// PRD Section 12: Unique index on provider plus providerId
UserSchema.index({ provider: 1, providerId: 1 }, { unique: true });
// MET-1 (T31): Windowed new user registration count
UserSchema.index({ createdAt: 1 });

export const UserModel: Model<IUser> =
  (mongoose.models.User as Model<IUser>) || mongoose.model<IUser>("User", UserSchema);
