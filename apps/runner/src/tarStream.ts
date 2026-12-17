import type { Writable } from "node:stream";

export interface TarStreamEntry {
  readonly name: string;
  readonly mode: number;
  readonly size: number;
  readonly chunks: readonly Buffer[];
}

const TAR_BLOCK_SIZE = 512;
const TAR_EOF_BYTES = 1024;

function writeAsciiField(
  buf: Buffer,
  offset: number,
  length: number,
  value: string
): void {
  buf.fill(0, offset, offset + length);
  buf.write(value.slice(0, length), offset, "ascii");
}

function writeOctalField(
  buf: Buffer,
  offset: number,
  length: number,
  value: number
): void {
  const oct = value.toString(8).padStart(length - 1, "0");
  buf.fill(0, offset, offset + length);
  buf.write(oct, offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

/**
 * Builds a deterministic 512-byte POSIX ustar header owned by root:root (0:0).
 */
export function buildUstarHeader(name: string, size: number, mode: number): Buffer {
  const nameBytes = Buffer.byteLength(name, "utf8");
  if (nameBytes === 0 || nameBytes > 99) {
    throw new Error(`Invalid tar entry name length: ${name}`);
  }
  if (size < 0 || !Number.isSafeInteger(size)) {
    throw new Error(`Invalid tar entry size: ${size}`);
  }

  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  writeAsciiField(header, 0, 100, name);
  writeOctalField(header, 100, 8, mode);
  writeOctalField(header, 108, 8, 0); // uid = 0 (root)
  writeOctalField(header, 116, 8, 0); // gid = 0 (root)
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, 0); // deterministic mtime = 0
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header[156] = 0x30; // '0' regular file
  writeAsciiField(header, 257, 6, "ustar\0");
  header.write("00", 263, "ascii");
  writeAsciiField(header, 265, 32, "root");
  writeAsciiField(header, 297, 32, "root");

  let checksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    checksum += header[i]!;
  }
  const chkStr = checksum.toString(8).padStart(6, "0");
  header.write(chkStr, 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

export function computeTarTotalLength(entries: readonly TarStreamEntry[]): number {
  let total = TAR_EOF_BYTES;
  for (const entry of entries) {
    const pad = (TAR_BLOCK_SIZE - (entry.size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
    total += TAR_BLOCK_SIZE + entry.size + pad;
  }
  return total;
}

async function writeChunkWithBackpressure(dest: Writable, chunk: Buffer): Promise<void> {
  if (chunk.length === 0) return;
  if (!dest.write(chunk)) {
    await new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        dest.off("drain", onDrain);
        dest.off("error", onError);
      };
      dest.once("drain", onDrain);
      dest.once("error", onError);
    });
  }
}

/**
 * Streams POSIX ustar headers, payload chunks, block padding, and EOF directly
 * into a Writable (e.g. HTTP request) without double-copying large payloads in RAM.
 */
export async function writeTarArchiveToStream(
  dest: Writable,
  entries: readonly TarStreamEntry[]
): Promise<void> {
  const zeroBlock = Buffer.alloc(TAR_BLOCK_SIZE, 0);

  for (const entry of entries) {
    let actualSize = 0;
    for (const chunk of entry.chunks) {
      actualSize += chunk.length;
    }
    if (actualSize !== entry.size) {
      throw new Error(
        `Tar entry ${entry.name} declared ${entry.size} bytes but received ${actualSize}`
      );
    }

    const header = buildUstarHeader(entry.name, entry.size, entry.mode);
    await writeChunkWithBackpressure(dest, header);

    for (const chunk of entry.chunks) {
      await writeChunkWithBackpressure(dest, chunk);
    }

    const pad = (TAR_BLOCK_SIZE - (entry.size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
    if (pad > 0) {
      await writeChunkWithBackpressure(dest, zeroBlock.subarray(0, pad));
    }
  }

  await writeChunkWithBackpressure(dest, Buffer.alloc(TAR_EOF_BYTES, 0));
}
