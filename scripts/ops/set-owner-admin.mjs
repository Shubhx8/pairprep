#!/usr/bin/env node
/**
 * Dry-run-by-default CLI to promote or demote an account's `role` (SEC-7).
 * Reads MONGODB_URI strictly from environment (zero hardcoded emails or URIs in git).
 *
 * Usage:
 *   MONGODB_URI=... node scripts/ops/set-owner-admin.mjs --email you@example.com --role owner-admin [--confirm]
 *   MONGODB_URI=... node scripts/ops/set-owner-admin.mjs --user-id <24hex> --role user [--confirm]
 */
import console from "node:console";
import mongoose from "mongoose";
import process from "node:process";

function parseArgs(argv) {
  const args = { email: "", userId: "", role: "", confirm: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--email") args.email = (argv[++i] ?? "").trim().toLowerCase();
    else if (a === "--user-id") args.userId = (argv[++i] ?? "").trim();
    else if (a === "--role") args.role = (argv[++i] ?? "").trim();
    else if (a === "--confirm") args.confirm = true;
  }
  return args;
}

async function main() {
  const mongoUri = (process.env.MONGODB_URI ?? "").trim();
  if (!mongoUri) {
    throw new Error("MONGODB_URI env var is required.");
  }
  const args = parseArgs(process.argv.slice(2));
  if (args.role !== "owner-admin" && args.role !== "user") {
    throw new Error('--role must be "owner-admin" or "user".');
  }
  if ((!args.email && !args.userId) || (args.email && args.userId)) {
    throw new Error("Specify exactly one of --email or --user-id.");
  }
  if (args.userId && !/^[a-f0-9]{24}$/i.test(args.userId)) {
    throw new Error("--user-id must be a 24-character hex ObjectId.");
  }

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    const users = mongoose.connection.collection("users");
    const filter = args.email
      ? { email: args.email }
      : { _id: new mongoose.Types.ObjectId(args.userId) };
    const existing = await users.findOne(filter, {
      projection: { provider: 1, displayName: 1, role: 1, disabled: 1 },
    });
    if (!existing) {
      throw new Error("Target user not found.");
    }

    const summary = {
      id: String(existing._id),
      provider: existing.provider,
      displayName: existing.displayName,
      currentRole: existing.role ?? "user",
      nextRole: args.role,
      disabled: Boolean(existing.disabled),
    };

    if (!args.confirm) {
      console.log("DRY RUN (pass --confirm to apply):", JSON.stringify(summary));
      return;
    }

    await users.updateOne(filter, { $set: { role: args.role } });
    console.log("UPDATED ROLE:", JSON.stringify(summary));
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

main().catch((err) => {
  process.stderr.write(
    `set-owner-admin failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
