import { UserModel, IUser } from "../models/users.js";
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
}

export const userRepo = new UserRepo();
