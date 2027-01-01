#!/usr/bin/env node
/**
 * Cross-platform encrypted MongoDB backup restore & verification drill (OPS-1 / OPS-4).
 * Uses zero-dep AES-256-GCM decrypt (backup-crypto.mjs), mandatory namespace remapping,
 * hard production-URI refusal guard, Docker mongo:7.0.16 fallback (Windows/macOS-safe),
 * 9-collection count verification, 1-room Yjs replay check, and scratch DB cleanup.
 */
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import console from "node:console";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";
import mongoose from "mongoose";
import * as Y from "yjs";
import { decryptFile } from "./backup-crypto.mjs";

const MONGO_IMAGE =
  "mongo:7.0.16@sha256:c630c59342c1493d50345136df2af14a76b9e827dd5316bfabee07a0880a5f3a";

const CORE_COLLECTIONS = [
  "users",
  "rooms",
  "problems",
  "problem_tests",
  "doc_updates",
  "doc_snapshots",
  "submissions",
  "scorecards",
  "events",
];

const NON_EMPTY_REQUIRED = ["users", "problems", "problem_tests"];

function parseArgs(argv) {
  const args = {
    file: "",
    targetUri: "",
    dbName: "",
    sourceDb: "pairprep",
    useDocker: false,
    allowProdOverride: false,
    keepDb: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file") args.file = argv[++i] ?? "";
    else if (a === "--target-uri") args.targetUri = argv[++i] ?? "";
    else if (a === "--db-name") args.dbName = argv[++i] ?? "";
    else if (a === "--source-db") args.sourceDb = argv[++i] ?? "pairprep";
    else if (a === "--use-docker") args.useDocker = true;
    else if (a === "--allow-prod-override") args.allowProdOverride = true;
    else if (a === "--keep-db") args.keepDb = true;
  }
  return args;
}

function hasCommand(cmd) {
  const res = spawnSync(cmd, ["--version"], { stdio: "ignore" });
  return res.status === 0;
}

function rewriteLocalhostForDocker(uri) {
  if (process.platform === "linux") return uri;
  return uri
    .replace(/\/\/127\.0\.0\.1(:|\/)/g, "//host.docker.internal$1")
    .replace(/\/\/localhost(:|\/)/g, "//host.docker.internal$1");
}

function buildTargetDbUri(baseUri, dbName) {
  const u = new URL(baseUri);
  u.pathname = `/${dbName}`;
  return u.toString();
}

function assertSafeTarget(targetUri, dbName, allowProdOverride) {
  if (!targetUri || !dbName) {
    throw new Error("Both --target-uri and --db-name are required.");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(dbName)) {
    throw new Error(`Invalid --db-name: ${dbName}`);
  }
  const prodHint = (process.env.PROD_MONGO_HOST_HINT || "").trim().toLowerCase();
  let host = "";
  try {
    host = new URL(targetUri).hostname.toLowerCase();
  } catch {
    throw new Error("Invalid --target-uri URL.");
  }
  const targetsProd =
    dbName.toLowerCase() === "pairprep" || (prodHint && host.includes(prodHint));
  if (targetsProd && !allowProdOverride) {
    throw new Error(
      "Refusing to restore into production DB/host without explicit --allow-prod-override."
    );
  }
}

function runMongorestore({ archivePath, targetUri, sourceDb, scratchDb, useDocker }) {
  const nsArgs = [
    `--nsInclude=${sourceDb}.*`,
    `--nsFrom=${sourceDb}.*`,
    `--nsTo=${scratchDb}.*`,
    "--gzip",
    "--drop",
  ];

  const shouldUseDocker = useDocker || !hasCommand("mongorestore");
  if (!shouldUseDocker) {
    const res = spawnSync(
      "mongorestore",
      [`--uri=${targetUri}`, `--archive=${archivePath}`, ...nsArgs],
      { stdio: "inherit" }
    );
    if (res.status !== 0) {
      throw new Error(`mongorestore exited with code ${res.status}`);
    }
    return "native";
  }

  const dockerUri = rewriteLocalhostForDocker(targetUri);
  const archiveDir = path.dirname(archivePath);
  const archiveFile = path.basename(archivePath);
  const netArgs = process.platform === "linux" ? ["--network=host"] : [];

  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      ...netArgs,
      "-v",
      `${archiveDir}:/work:ro`,
      "-e",
      `RESTORE_MONGODB_URI=${dockerUri}`,
      MONGO_IMAGE,
      "sh",
      "-c",
      `mongorestore --uri="$RESTORE_MONGODB_URI" --archive="/work/${archiveFile}" ${nsArgs.join(" ")}`,
    ],
    { stdio: "inherit" }
  );
  if (res.status !== 0) {
    throw new Error(`Docker mongorestore exited with code ${res.status}`);
  }
  return "docker";
}

function toUint8Array(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Buffer.isBuffer(value.buffer)) {
    const len =
      typeof value.length === "function" ? value.length() : value.buffer.byteLength;
    return new Uint8Array(
      value.buffer.buffer,
      value.buffer.byteOffset,
      Math.min(len, value.buffer.byteLength)
    );
  }
  if (value.buffer instanceof ArrayBuffer) {
    const offset = typeof value.byteOffset === "number" ? value.byteOffset : 0;
    const len =
      typeof value.length === "function"
        ? value.length()
        : value.buffer.byteLength - offset;
    return new Uint8Array(value.buffer, offset, len);
  }
  return null;
}

async function main() {
  const startedAt = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const passphrase = process.env.BACKUP_ENCRYPTION_KEY ?? "";
  assertSafeTarget(args.targetUri, args.dbName, args.allowProdOverride);
  if (!args.file || !fs.existsSync(args.file)) {
    throw new Error("Encrypted backup --file is missing or does not exist.");
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pairprep-restore-"));
  const archivePath = path.join(tmpDir, "restored.archive.gz");
  let conn = null;

  try {
    console.log("1. Decrypting backup with AES-256-GCM...");
    await decryptFile(args.file, archivePath, passphrase);
    const stat = await fs.promises.stat(archivePath);
    if (stat.size <= 0) {
      throw new Error("Decrypted archive is empty.");
    }

    console.log(`2. Restoring namespace '${args.sourceDb}.*' -> '${args.dbName}.*'...`);
    const runnerMode = runMongorestore({
      archivePath,
      targetUri: args.targetUri,
      sourceDb: args.sourceDb,
      scratchDb: args.dbName,
      useDocker: args.useDocker,
    });

    console.log(`3. Verifying collection counts (${runnerMode})...`);
    const verifyUri = buildTargetDbUri(args.targetUri, args.dbName);
    conn = await mongoose.createConnection(verifyUri).asPromise();
    const counts = {};
    for (const col of CORE_COLLECTIONS) {
      counts[col] = await conn.collection(col).countDocuments();
    }
    console.log("Collection counts:", JSON.stringify(counts));

    for (const reqCol of NON_EMPTY_REQUIRED) {
      if ((counts[reqCol] ?? 0) <= 0) {
        throw new Error(`Verification failed: '${reqCol}' has 0 documents.`);
      }
    }

    console.log("4. Verifying 1-room Yjs replay reconstruction...");
    const sampleRoom = await conn.collection("rooms").findOne({});
    if (sampleRoom) {
      const roomId = String(sampleRoom._id);
      const snap = await conn
        .collection("doc_snapshots")
        .findOne({ roomId }, { sort: { seq: 1 } });
      const updates = await conn
        .collection("doc_updates")
        .find({ roomId })
        .sort({ seq: 1 })
        .limit(50)
        .toArray();
      const doc = new Y.Doc();
      try {
        const snapBytes = toUint8Array(snap?.state);
        if (snapBytes) {
          Y.applyUpdate(doc, snapBytes);
        }
        for (const u of updates) {
          const updateBytes = toUint8Array(u.update);
          if (updateBytes) {
            Y.applyUpdate(doc, updateBytes);
          }
        }
        const encoded = Y.encodeStateAsUpdate(doc);
        console.log(
          `Yjs decode check OK (roomId=${roomId}, updatesChecked=${updates.length}, stateBytes=${encoded.byteLength}).`
        );
      } finally {
        doc.destroy();
      }
    } else {
      console.log("No rooms found in backup; skipping Yjs replay sample.");
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(`Restore drill PASSED in ${elapsedSec}s.`);
  } finally {
    if (conn) {
      if (!args.keepDb) {
        try {
          await conn.dropDatabase();
          console.log(`Dropped scratch database '${args.dbName}'.`);
        } catch (dropErr) {
          console.error("Failed to drop scratch database:", dropErr);
        }
      }
      await conn.close().catch(() => {});
    }
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  process.stderr.write(
    `restore-backup failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
