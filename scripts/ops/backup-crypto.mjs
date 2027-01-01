#!/usr/bin/env node
/**
 * Zero-dependency streaming AES-256-GCM authenticated backup encryption helper.
 * Binary format: [magic "PPBK1\0" (6B)][salt (16B)][iv (12B)][ciphertext...][authTag (16B)]
 *
 * Works identically on Linux, macOS, and Windows PowerShell (Node >= 22).
 * Passphrase is read strictly from BACKUP_ENCRYPTION_KEY env var (never CLI argv).
 */
import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const MAGIC = Buffer.from("PPBK1\0", "ascii"); // 6 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN; // 34 bytes
const MIN_CIPHERTEXT_LEN = HEADER_LEN + TAG_LEN; // 50 bytes
const PBKDF2_ITERS = 600_000;
const KEY_LEN = 32;

function validatePassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 16) {
    throw new Error("BACKUP_ENCRYPTION_KEY must be at least 16 characters.");
  }
}

function deriveKey(passphrase, salt) {
  return crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERS, KEY_LEN, "sha256");
}

export async function encryptFile(inputPath, outputPath, passphrase) {
  validatePassphrase(passphrase);
  const stat = await fs.promises.stat(inputPath);
  if (!stat.isFile()) {
    throw new Error(`Input is not a regular file: ${inputPath}`);
  }

  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const tmpPath = `${outputPath}.tmp.${process.pid}`;
  try {
    await fs.promises.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
    const outStream = fs.createWriteStream(tmpPath, { flags: "w" });
    outStream.write(MAGIC);
    outStream.write(salt);
    outStream.write(iv);

    await pipeline(fs.createReadStream(inputPath), cipher, outStream, { end: false });
    const authTag = cipher.getAuthTag();
    await new Promise((resolve, reject) => {
      outStream.end(authTag, (err) => (err ? reject(err) : resolve()));
    });

    await fs.promises.rename(tmpPath, outputPath);
  } catch (err) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function decryptFile(inputPath, outputPath, passphrase) {
  validatePassphrase(passphrase);
  const stat = await fs.promises.stat(inputPath);
  if (!stat.isFile() || stat.size < MIN_CIPHERTEXT_LEN) {
    throw new Error(
      `Encrypted backup file is missing or too short (min ${MIN_CIPHERTEXT_LEN} bytes).`
    );
  }

  const fh = await fs.promises.open(inputPath, "r");
  let header;
  let authTag;
  try {
    header = Buffer.alloc(HEADER_LEN);
    authTag = Buffer.alloc(TAG_LEN);
    await fh.read(header, 0, HEADER_LEN, 0);
    await fh.read(authTag, 0, TAG_LEN, stat.size - TAG_LEN);
  } finally {
    await fh.close();
  }

  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("Invalid backup header magic (expected PPBK1).");
  }

  const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
  const iv = header.subarray(MAGIC.length + SALT_LEN, HEADER_LEN);
  const key = deriveKey(passphrase, salt);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);

  const tmpPath = `${outputPath}.tmp.${process.pid}`;
  try {
    await fs.promises.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
    const cipherEnd = stat.size - TAG_LEN - 1;
    const readStream =
      cipherEnd >= HEADER_LEN
        ? fs.createReadStream(inputPath, { start: HEADER_LEN, end: cipherEnd })
        : fs.createReadStream(inputPath, { start: HEADER_LEN, end: HEADER_LEN });

    const outStream = fs.createWriteStream(tmpPath, { flags: "w" });
    if (cipherEnd < HEADER_LEN) {
      readStream.destroy();
      decipher.final();
      await new Promise((resolve, reject) => {
        outStream.end((err) => (err ? reject(err) : resolve()));
      });
    } else {
      await pipeline(readStream, decipher, outStream);
    }

    await fs.promises.rename(tmpPath, outputPath);
  } catch (err) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function parseArgs(argv) {
  const mode = argv[0];
  let inputPath = "";
  let outputPath = "";
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === "--in") inputPath = argv[++i] ?? "";
    else if (argv[i] === "--out") outputPath = argv[++i] ?? "";
  }
  return { mode, inputPath, outputPath };
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const { mode, inputPath, outputPath } = parseArgs(process.argv.slice(2));
  const passphrase = process.env.BACKUP_ENCRYPTION_KEY ?? "";
  if ((mode !== "encrypt" && mode !== "decrypt") || !inputPath || !outputPath) {
    process.stderr.write(
      "Usage: BACKUP_ENCRYPTION_KEY=<secret> node scripts/ops/backup-crypto.mjs <encrypt|decrypt> --in <file> --out <file>\n"
    );
    process.exit(1);
  }
  try {
    if (mode === "encrypt") {
      await encryptFile(inputPath, outputPath, passphrase);
    } else {
      await decryptFile(inputPath, outputPath, passphrase);
    }
  } catch (err) {
    process.stderr.write(
      `backup-crypto failed: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  }
}
