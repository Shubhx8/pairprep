import * as Y from "yjs";
import {
  SYSTEM_ACTOR_ID,
  computeContributionBreakdown,
  type AuthorInfo,
  type ContributionBreakdown,
} from "@pairprep/shared/authorship";
import {
  ROOM_CONFIG_MAP_NAME,
  SUPPORTED_CODE_LANGUAGES,
  resolveActiveCodeFieldName,
  type ReplayResponse,
  type ReplaySnapshotDto,
  type ReplayUpdateDto,
  type SupportedCodeLanguage,
} from "@pairprep/shared/replay";
import { buildAuthorshipSegments } from "./yjsAuthorshipWalk.js";

const SUPPORTED_LANG_SET: ReadonlySet<string> = new Set(SUPPORTED_CODE_LANGUAGES);

export function base64ToUint8Array(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface ReplayFrameState {
  index: number; // -1 = base snapshot / empty, 0..updates.length-1 = applied through update[index]
  seq: number;
  tsMs: number;
  language: SupportedCodeLanguage;
  problemId: string | null;
  fieldName: string;
  code: string;
  breakdown: ContributionBreakdown;
  changedLines: Set<number>;
  activeAuthorId: string | null;
}

interface ReplayCheckpoint {
  index: number; // update index already applied in `state` (-1 for base snapshot)
  seq: number;
  tsMs: number;
  state: Uint8Array;
}

/**
 * Pure client-side Yjs replay engine (zero WebSocket / Hocuspocus connections).
 * - O(1) incremental forward stepping onto a single live `Y.Doc`.
 * - Rebuilds from nearest adaptive checkpoint (destroying old `Y.Doc`) on backward
 *   scrubs or large forward jumps past a closer checkpoint.
 * - Resolves PR #42 per-language `Y.Text` buffers directly from `roomConfig` at
 *   every frame (preserving `Starter` + multi-peer `ATTR-6` authorship and legacy `"code"` fallback).
 */
export class ReplayEngine {
  private readonly initialLanguage: SupportedCodeLanguage;
  private readonly authors: readonly AuthorInfo[];
  private readonly clientMap: Map<number, string>;
  private readonly baseSnapshot: ReplaySnapshotDto | null;
  private readonly baseStateBytes: Uint8Array | null;
  private readonly updates: ReplayUpdateDto[] = [];
  private readonly updateBytes: Uint8Array[] = [];
  private readonly updateTsMs: number[] = [];
  private readonly checkpoints: ReplayCheckpoint[] = [];

  private doc: Y.Doc;
  private currentIndex = -1;
  private currentSeq = 0;
  private currentTsMs = 0;
  private checkpointInterval = 25;
  private prevLines: string[] = [];
  private prevFieldName = "";

  constructor(initial: {
    language: SupportedCodeLanguage;
    authors: readonly AuthorInfo[];
    clientMap: Record<string, string>;
    baseSnapshot: ReplaySnapshotDto | null;
    updates: readonly ReplayUpdateDto[];
  }) {
    this.initialLanguage = initial.language;
    this.authors = initial.authors;
    this.clientMap = new Map<number, string>();
    for (const [k, v] of Object.entries(initial.clientMap)) {
      const cid = Number(k);
      if (Number.isFinite(cid) && typeof v === "string") {
        this.clientMap.set(cid, v);
      }
    }
    this.baseSnapshot = initial.baseSnapshot;
    this.baseStateBytes = initial.baseSnapshot?.stateB64
      ? base64ToUint8Array(initial.baseSnapshot.stateB64)
      : null;

    this.doc = new Y.Doc();
    if (this.baseStateBytes && this.baseStateBytes.byteLength > 0) {
      Y.applyUpdate(this.doc, this.baseStateBytes);
      this.currentSeq = initial.baseSnapshot!.seq;
      this.currentTsMs = Date.parse(initial.baseSnapshot!.ts) || 0;
    }

    this.checkpoints.push({
      index: -1,
      seq: this.currentSeq,
      tsMs: this.currentTsMs,
      state: Y.encodeStateAsUpdate(this.doc),
    });

    this.appendUpdates(initial.updates);
  }

  public static fromResponse(resp: ReplayResponse): ReplayEngine {
    return new ReplayEngine({
      language: resp.language,
      authors: resp.authors,
      clientMap: resp.clientMap,
      baseSnapshot: resp.baseSnapshot,
      updates: resp.updates,
    });
  }

  public get updateCount(): number {
    return this.updates.length;
  }

  public get frameIndex(): number {
    return this.currentIndex;
  }

  public getStartTsMs(): number {
    if (this.baseSnapshot) {
      const baseMs = Date.parse(this.baseSnapshot.ts);
      if (Number.isFinite(baseMs) && baseMs > 0) return baseMs;
    }
    if (this.updateTsMs.length > 0) return this.updateTsMs[0]!;
    return 0;
  }

  public getEndTsMs(): number {
    if (this.updateTsMs.length > 0) return this.updateTsMs[this.updateTsMs.length - 1]!;
    return this.getStartTsMs();
  }

  public getUpdateTsAt(index: number): number {
    if (index < 0) return this.getStartTsMs();
    if (index >= this.updateTsMs.length) return this.getEndTsMs();
    return this.updateTsMs[index]!;
  }

  /** Appends streamed pagination updates without disturbing the current playback position. */
  public appendUpdates(rows: readonly ReplayUpdateDto[]): void {
    const existingLastSeq =
      this.updates.length > 0
        ? this.updates[this.updates.length - 1]!.seq
        : (this.baseSnapshot?.seq ?? -1);

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.seq <= existingLastSeq) continue;
      this.updates.push(row);
      this.updateBytes.push(base64ToUint8Array(row.updateB64));
      const rawTs = Date.parse(row.ts) || 0;
      const prevTs =
        this.updateTsMs.length > 0
          ? this.updateTsMs[this.updateTsMs.length - 1]
          : undefined;
      const clampedTs = prevTs !== undefined ? Math.max(prevTs, rawTs) : rawTs;
      this.updateTsMs.push(clampedTs);
    }

    // Adaptive checkpoint interval bounds RAM even on 10,000+ update rooms
    this.checkpointInterval = Math.max(25, Math.ceil(this.updates.length / 100));
  }

  /** Finds the latest update index with `ts <= targetTsMs` (`-1` if before first update). */
  public findIndexForTimestamp(targetTsMs: number): number {
    if (this.updates.length === 0) return -1;
    if (targetTsMs >= this.getEndTsMs()) return this.updates.length - 1;
    let lo = 0;
    let hi = this.updateTsMs.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.updateTsMs[mid]! <= targetTsMs) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  /** Loads an on-demand compacted snapshot binary directly into a fresh Y.Doc (RP-6). */
  public seekToExternalSnapshot(snapshot: ReplaySnapshotDto): ReplayFrameState {
    const nextDoc = new Y.Doc();
    const bytes = base64ToUint8Array(snapshot.stateB64);
    if (bytes.byteLength > 0) {
      Y.applyUpdate(nextDoc, bytes);
    }
    this.doc.destroy();
    this.doc = nextDoc;
    this.currentIndex = -1;
    this.currentSeq = snapshot.seq;
    this.currentTsMs = Date.parse(snapshot.ts) || 0;
    return this.buildFrame(null, true);
  }

  /**
   * Seeks to update index `targetIndex` (`-1` .. `updates.length - 1`).
   * Uses O(1) incremental `Y.applyUpdate` forward whenever possible; only rebuilds
   * from the nearest checkpoint (destroying old `Y.Doc`) on backward scrubs or large jumps.
   */
  public seekToIndex(targetIndex: number): ReplayFrameState {
    const clamped = Math.max(-1, Math.min(this.updates.length - 1, targetIndex));
    if (clamped === this.currentIndex && this.prevFieldName !== "") {
      return this.buildFrame(
        clamped >= 0 ? (this.updates[clamped]?.authorId ?? null) : null,
        false
      );
    }

    const nearestCp = this.findNearestCheckpoint(clamped);
    const shouldRestoreFromCheckpoint =
      clamped < this.currentIndex || nearestCp.index > this.currentIndex;

    if (shouldRestoreFromCheckpoint) {
      const nextDoc = new Y.Doc();
      if (nearestCp.state.byteLength > 0) {
        Y.applyUpdate(nextDoc, nearestCp.state);
      }
      this.doc.destroy();
      this.doc = nextDoc;
      this.currentIndex = nearestCp.index;
      this.currentSeq = nearestCp.seq;
      this.currentTsMs = nearestCp.tsMs;
    }

    let lastAuthorId: string | null =
      this.currentIndex >= 0 ? (this.updates[this.currentIndex]?.authorId ?? null) : null;

    for (let i = this.currentIndex + 1; i <= clamped; i++) {
      const bytes = this.updateBytes[i]!;
      if (bytes.byteLength > 0) {
        Y.applyUpdate(this.doc, bytes);
      }
      this.currentIndex = i;
      this.currentSeq = this.updates[i]!.seq;
      this.currentTsMs = this.updateTsMs[i]!;
      lastAuthorId = this.updates[i]!.authorId;

      if (i > 0 && i % this.checkpointInterval === 0) {
        this.recordCheckpoint(i);
      }
    }

    return this.buildFrame(lastAuthorId, true);
  }

  /** Returns the raw, untrimmed text of the active `Y.Text` buffer (RP-4 byte-exactness). */
  public getCurrentRawText(): string {
    const { fieldName } = this.resolveActiveMeta();
    if (!this.doc.share.has(fieldName)) return "";
    return this.doc.getText(fieldName).toString();
  }

  public destroy(): void {
    this.doc.destroy();
    this.checkpoints.length = 0;
  }

  private findNearestCheckpoint(targetIndex: number): ReplayCheckpoint {
    let best = this.checkpoints[0]!;
    for (let i = 1; i < this.checkpoints.length; i++) {
      const cp = this.checkpoints[i]!;
      if (cp.index <= targetIndex && cp.index > best.index) {
        best = cp;
      }
    }
    return best;
  }

  private recordCheckpoint(index: number): void {
    if (this.checkpoints.some((c) => c.index === index)) return;
    this.checkpoints.push({
      index,
      seq: this.updates[index]!.seq,
      tsMs: this.updateTsMs[index]!,
      state: Y.encodeStateAsUpdate(this.doc),
    });
    if (this.checkpoints.length > 1 && this.checkpoints.length > 120) {
      // Keep base snapshot (index 0) and thin oldest intermediate checkpoints
      this.checkpoints.splice(1, 1);
    }
  }

  private resolveActiveMeta(): {
    language: SupportedCodeLanguage;
    problemId: string | null;
    fieldName: string;
  } {
    const configMap = this.doc.share.has(ROOM_CONFIG_MAP_NAME)
      ? this.doc.getMap(ROOM_CONFIG_MAP_NAME)
      : null;
    const rawLang = configMap?.get("language");
    const language: SupportedCodeLanguage =
      typeof rawLang === "string" && SUPPORTED_LANG_SET.has(rawLang)
        ? (rawLang as SupportedCodeLanguage)
        : this.initialLanguage;
    const rawProblem = configMap?.get("activeProblemId");
    const problemId =
      typeof rawProblem === "string" && rawProblem.trim().length > 0 ? rawProblem : null;
    const fieldName = resolveActiveCodeFieldName(this.doc, problemId, language);
    return { language, problemId, fieldName };
  }

  private buildFrame(
    activeAuthorId: string | null,
    computeDiff: boolean
  ): ReplayFrameState {
    const { language, problemId, fieldName } = this.resolveActiveMeta();
    const ytext = this.doc.share.has(fieldName) ? this.doc.getText(fieldName) : null;
    const code = ytext ? ytext.toString() : "";

    const segments = ytext ? buildAuthorshipSegments(ytext, this.clientMap).segments : [];
    const breakdown = computeContributionBreakdown(segments, this.authors);

    const changedLines = new Set<number>();
    const currLines = code.split("\n");
    if (computeDiff) {
      if (this.prevFieldName && this.prevFieldName === fieldName) {
        const maxLen = Math.max(this.prevLines.length, currLines.length);
        for (let i = 0; i < maxLen; i++) {
          if (this.prevLines[i] !== currLines[i]) {
            changedLines.add(i + 1);
          }
        }
      }
      this.prevLines = currLines;
      this.prevFieldName = fieldName;
    }

    const resolvedAuthorId =
      activeAuthorId === "system:problem_change" ? SYSTEM_ACTOR_ID : activeAuthorId;

    return {
      index: this.currentIndex,
      seq: this.currentSeq,
      tsMs: this.currentTsMs,
      language,
      problemId,
      fieldName,
      code,
      breakdown,
      changedLines,
      activeAuthorId: resolvedAuthorId,
    };
  }
}
