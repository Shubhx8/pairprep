import mongoose from "mongoose";
import type { Server } from "socket.io";
import { UserModel, IUser } from "../models/users.js";
import { RoomModel } from "../models/rooms.js";
import { RoomMemberModel } from "../models/room_members.js";
import { ProblemModel } from "../models/problems.js";
import { ProblemTestModel } from "../models/problem_tests.js";
import { MessageModel } from "../models/messages.js";
import { EventModel } from "../models/events.js";
import { SubmissionModel } from "../models/submissions.js";
import { CandidateReflectionModel } from "../models/candidate_reflections.js";
import { outboxService } from "../events/outboxService.js";
import { clientMapRepo } from "./clientMapRepo.js";
import { mergeUserSettings, type UserSettings } from "@pairprep/shared";

export class UserRepo {
  public async findById(id: string): Promise<IUser | null> {
    return UserModel.findById(id).exec();
  }

  public async findByProvider(
    provider: "google" | "github",
    providerId: string
  ): Promise<IUser | null> {
    return UserModel.findOne({ provider, providerId }).exec();
  }

  public async upsertUser(data: {
    provider: "google" | "github";
    providerId: string;
    displayName: string;
    avatarUrl?: string;
    email?: string | null;
    role?: "user" | "owner-admin";
  }): Promise<IUser> {
    const filter = { provider: data.provider, providerId: data.providerId };
    const safeAvatarUrl =
      data.avatarUrl && data.avatarUrl.startsWith("https://")
        ? data.avatarUrl
        : undefined;

    const setFields: Record<string, unknown> = {
      lastLoginAt: new Date(),
    };
    if (data.email != null) {
      setFields["email"] = data.email;
    }

    const update = {
      $setOnInsert: {
        displayName: data.displayName,
        avatarUrl: safeAvatarUrl,
        role: data.role || "user",
        createdAt: new Date(),
        disabled: false,
      },
      $set: setFields,
    };

    try {
      const user = await UserModel.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
      }).exec();
      return user!;
    } catch (err: unknown) {
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code: number }).code === 11000
      ) {
        const existing = await UserModel.findOne(filter).exec();
        if (existing) {
          return existing;
        }
      }
      throw err;
    }
  }

  public async updateDisplayName(id: string, displayName: string): Promise<IUser | null> {
    return UserModel.findByIdAndUpdate(
      id,
      { $set: { displayName } },
      { returnDocument: "after", runValidators: true }
    ).exec();
  }

  public async getSettings(
    id: string
  ): Promise<{ found: boolean; settings: UserSettings }> {
    const doc = await UserModel.findById(id).select("settings").lean().exec();
    if (!doc) {
      return { found: false, settings: mergeUserSettings(undefined) };
    }
    return { found: true, settings: mergeUserSettings(doc.settings) };
  }

  public async updateSettings(
    id: string,
    settings: UserSettings
  ): Promise<UserSettings | null> {
    const doc = await UserModel.findByIdAndUpdate(
      id,
      { $set: { settings } },
      { returnDocument: "after", runValidators: true }
    )
      .select("settings")
      .lean()
      .exec();

    if (!doc) {
      return null;
    }

    return mergeUserSettings(doc.settings);
  }

  public async getSavedProblemIds(id: string): Promise<string[]> {
    const doc = await UserModel.findById(id)
      .select("savedProblemIds")
      .lean<{ savedProblemIds?: string[] }>()
      .exec();
    return Array.isArray(doc?.savedProblemIds) ? doc.savedProblemIds.map(String) : [];
  }

  /**
   * Atomically bookmarks a problem ID up to maxSaved (default 250).
   * Idempotent if the ID is already present (even at cap).
   */
  public async addSavedProblemId(
    id: string,
    problemId: string,
    maxSaved = 250
  ): Promise<
    { ok: true; problemIds: string[] } | { ok: false; reason: "not_found" | "limit" }
  > {
    const updated = await UserModel.findOneAndUpdate(
      {
        _id: id,
        $or: [
          { savedProblemIds: problemId },
          {
            $expr: {
              $lt: [{ $size: { $ifNull: ["$savedProblemIds", []] } }, maxSaved],
            },
          },
        ],
      },
      { $addToSet: { savedProblemIds: problemId } },
      { returnDocument: "after" }
    )
      .select("savedProblemIds")
      .lean<{ savedProblemIds?: string[] }>()
      .exec();

    if (updated) {
      return {
        ok: true,
        problemIds: Array.isArray(updated.savedProblemIds)
          ? updated.savedProblemIds.map(String)
          : [],
      };
    }

    const exists = await UserModel.exists({ _id: id }).exec();
    return { ok: false, reason: exists ? "limit" : "not_found" };
  }

  public async removeSavedProblemId(
    id: string,
    problemId: string
  ): Promise<string[] | null> {
    const updated = await UserModel.findByIdAndUpdate(
      id,
      { $pull: { savedProblemIds: problemId } },
      { returnDocument: "after" }
    )
      .select("savedProblemIds")
      .lean<{ savedProblemIds?: string[] }>()
      .exec();
    if (!updated) return null;
    return Array.isArray(updated.savedProblemIds)
      ? updated.savedProblemIds.map(String)
      : [];
  }

  /**
   * Immediately deletes a user account and cascades all owned rooms, custom problems,
   * reflections, memberships, and sessions while preserving other owners' rooms safely.
   */
  public async deleteAccountCascade(userId: string, io?: Server): Promise<boolean> {
    // 1. Delete every room owned by this user via the durable outbox eviction pipeline
    const ownedRooms = await RoomModel.find({
      ownerId: userId,
      status: { $ne: "deleted" },
    })
      .select("_id slug")
      .lean()
      .exec();

    for (const owned of ownedRooms) {
      const rid = String(owned._id);
      try {
        await outboxService.executeRoomDeletion({
          roomId: rid,
          slug: String(owned.slug),
          io,
        });
      } catch {
        // Proceed idempotently if room was concurrently deleted
      }
      await clientMapRepo.deleteByRoom(rid);
    }

    // 2. Delete user's private custom problems and their tests
    const customProblems = await ProblemModel.find({
      visibility: "private",
      ownerId: userId,
    })
      .select("_id")
      .lean()
      .exec();
    if (customProblems.length > 0) {
      const problemIds = customProblems.map((p) => String(p._id));
      await ProblemTestModel.deleteMany({ problemId: { $in: problemIds } }).exec();
      await ProblemModel.deleteMany({ _id: { $in: problemIds } }).exec();
    }

    // 3. Remove memberships in other owners' rooms & safely decrement memberCount
    await CandidateReflectionModel.deleteMany({ candidateMemberId: userId }).exec();
    const otherMemberships = await RoomMemberModel.find({
      memberId: userId,
      removedAt: null,
    })
      .select("roomId")
      .lean()
      .exec();
    const otherRoomIds = [...new Set(otherMemberships.map((m) => m.roomId))];
    await RoomMemberModel.deleteMany({ memberId: userId }).exec();
    for (const rid of otherRoomIds) {
      const remainingCount = await RoomMemberModel.countDocuments({
        roomId: rid,
        removedAt: null,
      }).exec();
      await RoomModel.updateOne(
        { _id: rid, status: { $ne: "deleted" } },
        { $set: { memberCount: Math.max(1, remainingCount) } }
      ).exec();
    }

    // 4. Anonymize denormalized display names inside other owners' rooms (zero PII kept)
    await Promise.all([
      MessageModel.updateMany(
        { authorId: userId },
        { $set: { authorName: "Deleted User" } }
      ).exec(),
      SubmissionModel.updateMany(
        { userId },
        { $set: { "submittedBy.displayName": "Deleted User" } }
      ).exec(),
      EventModel.updateMany(
        { userId, "payload.memberName": { $exists: true } },
        { $set: { "payload.memberName": "Deleted User" } }
      ).exec(),
    ]);

    // 5. Purge all MongoDB sessions for this user (validated 24-hex ObjectId only — zero ReDoS)
    await this.purgeSessionsForUser(userId);

    // 6. Delete user document (removes email, displayName, avatarUrl, settings, savedProblemIds)
    const deleted = await UserModel.findByIdAndDelete(userId).exec();
    return deleted !== null;
  }

  /**
   * Purges all connect-mongo session documents belonging to a validated 24-hex userId.
   * Reused by account deletion (T26) and owner-admin account disabling (T30 SEC-7).
   */
  public async purgeSessionsForUser(userId: string): Promise<number> {
    if (mongoose.connection.readyState !== 1 || !/^[a-f0-9]{24}$/i.test(userId)) {
      return 0;
    }
    const pattern = `"passport":\\{"user":"${userId}"\\}`;
    const result = await mongoose.connection
      .collection("sessions")
      .deleteMany({ session: { $regex: pattern } });
    return result.deletedCount ?? 0;
  }
}

export const userRepo = new UserRepo();
