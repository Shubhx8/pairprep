import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  PROBLEM_MAX_BANK_COMBINED_TEST_BYTES,
  ProblemBankFileSchema,
  utf8ByteLength,
} from "@pairprep/shared/problems";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bankDir = path.resolve(__dirname, "../../../../../content/problems/bank");
const refDir = path.resolve(__dirname, "../../../../../content/problems/reference");

const LANGS = [
  { key: "python", ext: ".py" },
  { key: "cpp", ext: ".cpp" },
  { key: "javascript", ext: ".js" },
] as const;

const SOFT_COMBINED_TEST_BYTES = 600 * 1024; // 600 KiB soft ceiling

describe("Problem bank static integrity (zero-DB fast gate)", () => {
  it("validates exact 158 bank JSONs (pairprep-150=150, blind-75=75, unique roadmapOrder 1..150), byte caps, and 3-language ref files", () => {
    const files = fs
      .readdirSync(bankDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    expect(files.length).toBe(158);

    const seenSlugs = new Set<string>();
    const seenTitles = new Set<string>();
    const seenOrders = new Set<number>();
    let pairprepCount = 0;
    let blind75Count = 0;

    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
      const parsed = ProblemBankFileSchema.parse(raw);

      expect(seenSlugs.has(parsed.slug), `duplicate slug ${parsed.slug}`).toBe(false);
      seenSlugs.add(parsed.slug);

      const normTitle = parsed.title.trim().toLowerCase().replace(/\s+/g, " ");
      expect(seenTitles.has(normTitle), `duplicate title ${parsed.title}`).toBe(false);
      seenTitles.add(normTitle);

      if (parsed.tracks?.includes("pairprep-150")) {
        pairprepCount++;
        expect(
          parsed.roadmapOrder,
          `${parsed.slug} must have roadmapOrder 1..150`
        ).toBeGreaterThanOrEqual(1);
        expect(parsed.roadmapOrder).toBeLessThanOrEqual(150);
        expect(
          seenOrders.has(parsed.roadmapOrder!),
          `duplicate roadmapOrder ${parsed.roadmapOrder}`
        ).toBe(false);
        seenOrders.add(parsed.roadmapOrder!);
      }
      if (parsed.tracks?.includes("blind-75")) {
        blind75Count++;
      }

      const combinedBytes = parsed.tests.reduce(
        (acc, t) => acc + utf8ByteLength(t.input) + utf8ByteLength(t.expected),
        0
      );
      expect(combinedBytes).toBeLessThanOrEqual(PROBLEM_MAX_BANK_COMBINED_TEST_BYTES);
      expect(
        combinedBytes,
        `${parsed.slug} exceeds 600 KiB soft ceiling`
      ).toBeLessThanOrEqual(SOFT_COMBINED_TEST_BYTES);

      const sortedTests = [...parsed.tests].sort((a, b) => a.order - b.order);
      for (let i = 0; i < parsed.samples.length; i++) {
        const sample = parsed.samples[i]!;
        const test = sortedTests[i]!;
        expect(test.isHidden).toBe(false);
        expect(test.input).toBe(sample.input);
        expect(test.expected).toBe(sample.expected);
      }
      expect(
        sortedTests.filter((t) => !t.isHidden).length,
        `${parsed.slug}: visible test count must equal samples.length`
      ).toBe(parsed.samples.length);

      for (const lang of LANGS) {
        const refPath = path.join(refDir, lang.key, `${parsed.slug}${lang.ext}`);
        expect(
          fs.existsSync(refPath),
          `missing ${lang.key} reference for ${parsed.slug}`
        ).toBe(true);
      }

      // Static uniqueness / non-ambiguity invariants (T22c)
      if (
        parsed.slug === "pilot-two-sum" ||
        parsed.slug === "two-sum-ii-input-array-is-sorted"
      ) {
        for (const t of sortedTests) {
          const [nums, target] = JSON.parse(t.input) as [number[], number];
          if (parsed.slug === "two-sum-ii-input-array-is-sorted") {
            for (let i = 1; i < nums.length; i++) {
              expect(
                nums[i]! >= nums[i - 1]!,
                `${parsed.slug} test[${t.order}]: not sorted`
              ).toBe(true);
            }
          } else {
            expect(
              nums.every((x) => x >= -1e9 && x <= 1e9),
              `${parsed.slug} test[${t.order}]: num out of range`
            ).toBe(true);
            expect(
              target >= -2e9 && target <= 2e9,
              `${parsed.slug} test[${t.order}]: target out of range`
            ).toBe(true);
          }
          const seen = new Map<number, number>();
          let pairs = 0;
          for (let i = 0; i < nums.length; i++) {
            const num = nums[i]!;
            pairs += seen.get(target - num) ?? 0;
            seen.set(num, (seen.get(num) ?? 0) + 1);
          }
          expect(pairs, `${parsed.slug} test[${t.order}]: non-unique pair`).toBe(1);
        }
      } else if (parsed.slug === "top-k-frequent-elements") {
        for (const t of sortedTests) {
          const [nums, k] = JSON.parse(t.input) as [number[], number];
          const freq = new Map<number, number>();
          for (const x of nums) freq.set(x, (freq.get(x) ?? 0) + 1);
          const freqs = [...freq.values()].sort((a, b) => b - a);
          if (k > 0 && k < freqs.length) {
            expect(
              freqs[k - 1] === freqs[k],
              `${parsed.slug} test[${t.order}]: frequency tie at k=${k}`
            ).toBe(false);
          }
        }
      } else if (parsed.slug === "k-closest-points-to-origin") {
        for (const t of sortedTests) {
          const [pts, k] = JSON.parse(t.input) as [Array<[number, number]>, number];
          const dists = pts.map(([x, y]) => x * x + y * y).sort((a, b) => a - b);
          if (k > 0 && k < dists.length) {
            expect(
              dists[k - 1] === dists[k],
              `${parsed.slug} test[${t.order}]: distance tie at k=${k}`
            ).toBe(false);
          }
        }
      } else if (parsed.slug === "minimum-window-substring") {
        for (const t of sortedTests) {
          const exp = JSON.parse(t.expected) as string;
          if (exp.length === 0) continue;
          const [s, sub] = JSON.parse(t.input) as [string, string];
          const need = new Map<string, number>();
          for (const c of sub) need.set(c, (need.get(c) ?? 0) + 1);
          let missing = sub.length;
          let l = 0;
          let bestLen = Infinity;
          const have = new Map<string, number>();
          const bests = new Set<string>();
          for (let r = 0; r < s.length; r++) {
            const c = s[r]!;
            if (need.has(c)) {
              const v = (have.get(c) ?? 0) + 1;
              have.set(c, v);
              if (v <= need.get(c)!) missing--;
            }
            while (missing === 0) {
              const len = r - l + 1;
              if (len < bestLen) {
                bestLen = len;
                bests.clear();
                bests.add(s.slice(l, r + 1));
              } else if (len === bestLen) {
                bests.add(s.slice(l, r + 1));
              }
              const lc = s[l++]!;
              if (need.has(lc)) {
                const v = (have.get(lc) ?? 0) - 1;
                have.set(lc, v);
                if (v < need.get(lc)!) missing++;
              }
            }
          }
          expect(bests.size, `${parsed.slug} test[${t.order}]: non-unique window`).toBe(
            1
          );
        }
      } else if (parsed.slug === "construct-binary-tree-from-preorder-and-inorder") {
        for (const t of sortedTests) {
          const [pre, ino] = JSON.parse(t.input) as [number[], number[]];
          expect(
            new Set(pre).size,
            `${parsed.slug} test[${t.order}]: duplicate preorder values`
          ).toBe(pre.length);
          expect(
            new Set(ino).size,
            `${parsed.slug} test[${t.order}]: duplicate inorder values`
          ).toBe(ino.length);
          expect([...pre].sort((a, b) => a - b)).toEqual([...ino].sort((a, b) => a - b));
        }
      } else if (parsed.slug === "gas-station") {
        for (const t of sortedTests) {
          const [gas, cost] = JSON.parse(t.input) as [number[], number[]];
          const exp = JSON.parse(t.expected) as number;
          const n = gas.length;
          const valid: number[] = [];
          for (let start = 0; start < n; start++) {
            let tank = 0;
            let ok = true;
            for (let step = 0; step < n; step++) {
              const idx = (start + step) % n;
              tank += gas[idx]! - cost[idx]!;
              if (tank < 0) {
                ok = false;
                break;
              }
            }
            if (ok) valid.push(start);
          }
          if (exp === -1) {
            expect(valid, `${parsed.slug} test[${t.order}]: expected -1`).toEqual([]);
          } else {
            expect(valid, `${parsed.slug} test[${t.order}]: non-unique start`).toEqual([
              exp,
            ]);
          }
        }
      } else if (parsed.slug === "hand-of-straights") {
        for (const t of sortedTests) {
          const [hand, groupSize] = JSON.parse(t.input) as [number[], number];
          expect(
            groupSize >= 1 && groupSize <= hand.length,
            `${parsed.slug} test[${t.order}]: groupSize=${groupSize} out of [1, ${hand.length}]`
          ).toBe(true);
        }
      } else if (parsed.slug === "single-number") {
        for (const t of sortedTests) {
          const [nums] = JSON.parse(t.input) as [number[]];
          expect(
            nums.every((x) => x >= -30000 && x <= 30000),
            `${parsed.slug} test[${t.order}]: num out of [-30000, 30000]`
          ).toBe(true);
        }
      } else if (
        parsed.slug === "contains-duplicate" ||
        parsed.slug === "longest-consecutive-sequence"
      ) {
        for (const t of sortedTests) {
          const [nums] = JSON.parse(t.input) as [number[]];
          expect(
            nums.every((x) => x >= -1e9 && x <= 1e9),
            `${parsed.slug} test[${t.order}]: num out of [-1e9, 1e9]`
          ).toBe(true);
        }
      } else if (parsed.slug === "daily-temperatures") {
        for (const t of sortedTests) {
          const [temps] = JSON.parse(t.input) as [number[]];
          expect(
            temps.every((x) => x >= 30 && x <= 100),
            `${parsed.slug} test[${t.order}]: temp out of [30, 100]`
          ).toBe(true);
        }
      } else if (parsed.slug === "merge-two-sorted-lists") {
        for (const t of sortedTests) {
          const [l1, l2] = JSON.parse(t.input) as [number[], number[]];
          expect(
            l1.every((x) => x >= -100 && x <= 100) &&
              l2.every((x) => x >= -100 && x <= 100),
            `${parsed.slug} test[${t.order}]: Node.val out of [-100, 100]`
          ).toBe(true);
        }
      } else if (parsed.slug === "remove-nth-node-from-end-of-list") {
        for (const t of sortedTests) {
          const [head] = JSON.parse(t.input) as [number[]];
          expect(
            head.every((x) => x >= 0 && x <= 100),
            `${parsed.slug} test[${t.order}]: Node.val out of [0, 100]`
          ).toBe(true);
        }
      }
    }

    expect(pairprepCount).toBe(150);
    expect(blind75Count).toBe(75);
    expect(seenOrders.size).toBe(150);
  });
});
