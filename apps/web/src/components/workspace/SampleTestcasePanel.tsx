import { useState, useMemo, useCallback, useEffect } from "react";
import { Plus, RotateCcw, Trash2, AlertCircle } from "lucide-react";
import {
  SAMPLE_RUN_MAX_CASES,
  parseJudgeArgsArray,
  type ProblemParamMeta,
  type SampleRunCaseInput,
} from "@pairprep/shared/judge";
import { cn } from "../../lib/utils.js";

export interface SampleTestcasePanelProps {
  paramMeta: readonly ProblemParamMeta[];
  canonicalSamples: readonly string[];
  cases: readonly SampleRunCaseInput[];
  selectedCaseIndex: number;
  readOnly?: boolean;
  onSelectCaseIndex: (index: number) => void;
  onChangeCases: (next: SampleRunCaseInput[]) => void;
  onValidationChange?: (hasInvalidCase: boolean) => void;
}

function splitArgsToFields(rawJson: string, count: number): string[] {
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return Array.from({ length: count }, (_, i) =>
        i < parsed.length ? JSON.stringify(parsed[i]) : ""
      );
    }
  } catch {
    // Fallback to empty slots for malformed initial string
  }
  return Array.from({ length: count }, () => "");
}

function combineFieldsToJson(fields: readonly string[]):
  | {
      ok: true;
      json: string;
    }
  | {
      ok: false;
      fieldErrors: Record<number, string>;
      rawFallback: string;
    } {
  const parsed: unknown[] = [];
  const fieldErrors: Record<number, string> = {};
  for (let i = 0; i < fields.length; i++) {
    const raw = (fields[i] ?? "").trim();
    if (raw.length === 0) {
      fieldErrors[i] = "Value cannot be empty";
      parsed.push(null);
      continue;
    }
    try {
      parsed.push(JSON.parse(raw));
    } catch {
      fieldErrors[i] = "Invalid JSON value";
      parsed.push(null);
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors, rawFallback: `[${fields.join(", ")}]` };
  }
  return { ok: true, json: JSON.stringify(parsed) };
}

/**
 * Lazy-loaded LeetCode-style Testcase editor for function-mode problems (T22a Rev 2).
 * Zero Zod imports — uses pure validators from `@pairprep/shared/judge`.
 */
export function SampleTestcasePanel({
  paramMeta,
  canonicalSamples,
  cases,
  selectedCaseIndex,
  readOnly = false,
  onSelectCaseIndex,
  onChangeCases,
  onValidationChange,
}: SampleTestcasePanelProps) {
  const safeSelectedPos = Math.max(
    0,
    cases.findIndex((c) => c.caseIndex === selectedCaseIndex)
  );
  const activeCase = cases[safeSelectedPos] ?? cases[0] ?? null;

  const [draftFields, setDraftFields] = useState<string[]>(() =>
    activeCase ? splitArgsToFields(activeCase.input, paramMeta.length) : []
  );
  const [fieldErrors, setFieldErrors] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!activeCase) {
      setDraftFields([]);
      setFieldErrors({});
      return;
    }
    setDraftFields(splitArgsToFields(activeCase.input, paramMeta.length));
    setFieldErrors({});
  }, [activeCase?.caseIndex, activeCase?.input, paramMeta.length]);

  const caseValidationMap = useMemo(() => {
    const map = new Map<number, string | null>();
    for (const c of cases) {
      const check = parseJudgeArgsArray(c.input, paramMeta);
      map.set(c.caseIndex, check.ok ? null : check.error);
    }
    return map;
  }, [cases, paramMeta]);

  const hasInvalidDraft = Object.keys(fieldErrors).length > 0;
  const hasInvalidAny =
    hasInvalidDraft || Array.from(caseValidationMap.values()).some((e) => e !== null);

  useEffect(() => {
    onValidationChange?.(hasInvalidAny);
  }, [hasInvalidAny, onValidationChange]);

  useEffect(() => {
    return () => {
      onValidationChange?.(false);
    };
  }, [onValidationChange]);

  const handleFieldChange = useCallback(
    (paramIdx: number, nextValue: string) => {
      if (!activeCase) return;
      const nextFields = draftFields.map((v, i) => (i === paramIdx ? nextValue : v));
      setDraftFields(nextFields);

      const combined = combineFieldsToJson(nextFields);
      if (!combined.ok) {
        setFieldErrors(combined.fieldErrors);
        return;
      }

      const typeCheck = parseJudgeArgsArray(combined.json, paramMeta);
      if (!typeCheck.ok) {
        setFieldErrors({ [paramIdx]: typeCheck.error });
        return;
      }

      setFieldErrors({});
      const canonical = canonicalSamples[activeCase.caseIndex];
      const isModified = canonical === undefined || canonical !== combined.json;
      onChangeCases(
        cases.map((c) =>
          c.caseIndex === activeCase.caseIndex
            ? { ...c, input: combined.json, isCustom: isModified }
            : c
        )
      );
    },
    [activeCase, draftFields, paramMeta, canonicalSamples, cases, onChangeCases]
  );

  const handleAddCase = useCallback(() => {
    if (cases.length >= SAMPLE_RUN_MAX_CASES) return;
    const used = new Set(cases.map((c) => c.caseIndex));
    let nextIdx = 0;
    while (used.has(nextIdx) && nextIdx < SAMPLE_RUN_MAX_CASES) nextIdx++;
    if (nextIdx >= SAMPLE_RUN_MAX_CASES) return;
    const seedInput = activeCase?.input ?? canonicalSamples[0] ?? "[]";
    onChangeCases([...cases, { caseIndex: nextIdx, input: seedInput, isCustom: true }]);
    onSelectCaseIndex(nextIdx);
  }, [cases, activeCase, canonicalSamples, onChangeCases, onSelectCaseIndex]);

  const handleRemoveCase = useCallback(
    (targetIdx: number) => {
      if (cases.length <= 1) return;
      const next = cases.filter((c) => c.caseIndex !== targetIdx);
      onChangeCases(next);
      if (selectedCaseIndex === targetIdx && next[0]) {
        onSelectCaseIndex(next[0].caseIndex);
      }
    },
    [cases, onChangeCases, selectedCaseIndex, onSelectCaseIndex]
  );

  const handleReset = useCallback(() => {
    const restored: SampleRunCaseInput[] = canonicalSamples.map((input, idx) => ({
      caseIndex: idx,
      input,
      isCustom: false,
    }));
    setFieldErrors({});
    onChangeCases(restored);
    if (restored[0]) {
      onSelectCaseIndex(restored[0].caseIndex);
    }
  }, [canonicalSamples, onChangeCases, onSelectCaseIndex]);

  const isAnyModified =
    cases.length !== canonicalSamples.length ||
    cases.some((c, i) => c.isCustom || c.input !== canonicalSamples[i]);

  if (!activeCase) {
    return (
      <p className="text-xs text-text-subtle py-4 text-center font-sans">
        No sample test cases available for this problem.
      </p>
    );
  }

  return (
    <div data-testid="sample-testcase-panel" className="space-y-3 font-sans">
      {/* Scrollable Case pill bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <div
            role="tablist"
            aria-label="Sample test cases"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 min-w-0"
          >
            {cases.map((c, pos) => {
              const isActive = c.caseIndex === activeCase.caseIndex;
              const isEdited =
                canonicalSamples[c.caseIndex] !== undefined &&
                c.input !== canonicalSamples[c.caseIndex];
              const isAdded = canonicalSamples[c.caseIndex] === undefined;
              const hasErr = Boolean(caseValidationMap.get(c.caseIndex));

              return (
                <button
                  key={c.caseIndex}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`testcase-pill-${c.caseIndex}`}
                  onClick={() => onSelectCaseIndex(c.caseIndex)}
                  className={cn(
                    "inline-flex min-h-[28px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "border-primary/45 bg-primary/12 text-primary"
                      : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover",
                    hasErr && "border-destructive/50 text-destructive-text"
                  )}
                >
                  <span className="tabular-nums">Case {pos + 1}</span>
                  {(isEdited || isAdded) && (
                    <span
                      title={isAdded ? "Custom case" : "Edited from sample"}
                      className="h-1.5 w-1.5 rounded-full bg-warning shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {!readOnly && cases.length < SAMPLE_RUN_MAX_CASES && (
            <button
              type="button"
              onClick={handleAddCase}
              data-testid="testcase-add-button"
              aria-label="Add custom test case"
              title="Add custom test case"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-dashed border-border-input text-text-subtle hover:text-primary hover:border-primary/45 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!readOnly && activeCase.isCustom && cases.length > 1 && (
            <button
              type="button"
              onClick={() => handleRemoveCase(activeCase.caseIndex)}
              data-testid="testcase-delete-button"
              aria-label="Remove custom test case"
              title="Remove custom test case"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-text-subtle hover:text-destructive-text hover:bg-destructive/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {!readOnly && isAnyModified && (
            <button
              type="button"
              onClick={handleReset}
              data-testid="testcase-reset-button"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Parameter inputs */}
      <div className="space-y-2.5">
        {paramMeta.map((param, idx) => {
          const inputId = `testcase-param-${activeCase.caseIndex}-${param.name}`;
          const errMsg = fieldErrors[idx];
          return (
            <div key={param.name} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={inputId}
                  className="text-[11px] font-mono text-text-secondary"
                >
                  <span className="font-semibold text-text-primary">{param.name}</span> =
                  <span className="ml-1.5 text-[10px] text-text-subtle">
                    ({param.type})
                  </span>
                </label>
                {activeCase.isCustom && idx === 0 && (
                  <span className="rounded border border-warning/35 bg-warning/12 px-1.5 py-0.5 text-[10px] font-medium text-warning">
                    Custom · runs without expected
                  </span>
                )}
              </div>
              <input
                id={inputId}
                data-testid={`testcase-input-${param.name}`}
                type="text"
                value={draftFields[idx] ?? ""}
                disabled={readOnly}
                onChange={(e) => handleFieldChange(idx, e.target.value)}
                spellCheck={false}
                autoComplete="off"
                className={cn(
                  "w-full rounded-lg border bg-surface px-2.5 py-1.5 font-mono text-xs text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                  errMsg ? "border-destructive/60" : "border-border-input"
                )}
              />
              {errMsg && (
                <p
                  role="alert"
                  data-testid={`testcase-error-${param.name}`}
                  className="inline-flex items-center gap-1 text-[11px] text-destructive-text"
                >
                  <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{errMsg}</span>
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
