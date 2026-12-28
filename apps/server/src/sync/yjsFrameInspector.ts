/**
 * Pure TypeScript Hocuspocus/Yjs wire-frame inspector (zero undeclared transitive imports).
 *
 * Extracts Yjs sync payloads from raw Hocuspocus WebSocket frames inside
 * `beforeHandleMessage`, where `rawUpdate` has layout:
 *   varString(documentName) + varUint(messageType) + ...
 *
 * For `messageType === 0` (Yjs Sync):
 *   syncType === 0: SyncStep1 (state vector)
 *   syncType === 1: SyncStep2 (update bytes)
 *   syncType === 2: Update (update bytes)
 */

export type YjsFrameInspectResult =
  | { kind: "sync_step2" | "update"; yUpdate: Uint8Array }
  | { kind: "sync_step1" | "awareness" | "other" | "invalid" };

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const SYNC_STEP_1 = 0;
const SYNC_STEP_2 = 1;
const SYNC_UPDATE = 2;

const textDecoder = new TextDecoder("utf-8", { fatal: false });

class SafeByteReader {
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {}

  readVarUint(): number | null {
    let num = 0;
    let mult = 1;
    // Cap at 5 bytes (32-bit+ varUint) to prevent runaway/crafted shifts
    for (let i = 0; i < 6; i++) {
      if (this.pos >= this.buf.length) return null;
      const byte = this.buf[this.pos++]!;
      num += (byte & 0x7f) * mult;
      if (byte < 0x80) return num;
      mult *= 128;
    }
    return null;
  }

  readVarUint8Array(): Uint8Array | null {
    const len = this.readVarUint();
    if (len === null || len < 0 || this.pos + len > this.buf.length) {
      return null;
    }
    const slice = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return slice;
  }

  readVarString(): string | null {
    const bytes = this.readVarUint8Array();
    if (bytes === null) return null;
    return textDecoder.decode(bytes);
  }
}

export function extractYjsSyncUpdate(rawFrame: Uint8Array): YjsFrameInspectResult {
  if (!(rawFrame instanceof Uint8Array) || rawFrame.byteLength === 0) {
    return { kind: "invalid" };
  }

  const reader = new SafeByteReader(rawFrame);
  const docName = reader.readVarString();
  if (docName === null) {
    return { kind: "invalid" };
  }

  const messageType = reader.readVarUint();
  if (messageType === null) {
    return { kind: "invalid" };
  }

  if (messageType === MSG_AWARENESS) {
    return { kind: "awareness" };
  }

  if (messageType !== MSG_SYNC) {
    return { kind: "other" };
  }

  const syncType = reader.readVarUint();
  if (syncType === null) {
    return { kind: "invalid" };
  }

  if (syncType === SYNC_STEP_1) {
    return { kind: "sync_step1" };
  }

  if (syncType === SYNC_STEP_2 || syncType === SYNC_UPDATE) {
    const yUpdate = reader.readVarUint8Array();
    if (yUpdate === null) {
      return { kind: "invalid" };
    }
    return {
      kind: syncType === SYNC_STEP_2 ? "sync_step2" : "update",
      yUpdate,
    };
  }

  return { kind: "other" };
}
