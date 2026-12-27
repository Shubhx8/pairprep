import { useState, type FormEvent } from "react";
import { Plus, Trash2, Lock, Eye, AlertCircle } from "lucide-react";
import type { ProblemDetailDto } from "@pairprep/shared/problems";
import { problemApi, ApiClientError } from "../../lib/apiClient.js";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
} from "../ui/Modal.js";
import { Button } from "../ui/Button.js";

const textEncoder = new TextEncoder();
const byteLen = (s: string) => textEncoder.encode(s).length;

const MAX_STATEMENT_BYTES = 16 * 1024;
const MAX_FIELD_BYTES = 16 * 1024;
const MAX_COMBINED_BYTES = 128 * 1024;

interface TestDraft {
  input: string;
  expected: string;
  isHidden: boolean;
}

export interface CustomProblemFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (problem: ProblemDetailDto) => void;
}

/**
 * Lazy-loaded PB-4 custom problem creation modal with live UTF-8 byte counters
 * matching the server's Buffer.byteLength validation caps.
 */
export function CustomProblemForm({
  open,
  onOpenChange,
  onCreated,
}: CustomProblemFormProps) {
  const [title, setTitle] = useState("");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [topicsInput, setTopicsInput] = useState("arrays");
  const [statementMd, setStatementMd] = useState("");
  const [constraintsMd, setConstraintsMd] = useState("");
  const [tests, setTests] = useState<TestDraft[]>([
    { input: "", expected: "", isHidden: false },
    { input: "", expected: "", isHidden: true },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const statementBytes = byteLen(statementMd);
  const combinedTestBytes = tests.reduce(
    (sum, t) => sum + byteLen(t.input) + byteLen(t.expected),
    0
  );
  const hasVisibleTest = tests.some((t) => !t.isHidden);

  const updateTest = (idx: number, patch: Partial<TestDraft>) => {
    setTests((prev) => prev.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const addTest = (isHidden: boolean) => {
    if (tests.length >= 25) return;
    setTests((prev) => [...prev, { input: "", expected: "", isHidden }]);
  };

  const removeTest = (idx: number) => {
    if (tests.length <= 1) return;
    setTests((prev) => prev.filter((_, i) => i !== idx));
  };

  const resetForm = () => {
    setTitle("");
    setDifficulty("medium");
    setTopicsInput("arrays");
    setStatementMd("");
    setConstraintsMd("");
    setTests([
      { input: "", expected: "", isHidden: false },
      { input: "", expected: "", isHidden: true },
    ]);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (title.trim().length < 3) {
      setError("Title must be at least 3 characters.");
      return;
    }
    if (!statementMd.trim()) {
      setError("Problem statement is required.");
      return;
    }
    if (statementBytes > MAX_STATEMENT_BYTES) {
      setError(`Statement exceeds ${MAX_STATEMENT_BYTES} UTF-8 bytes.`);
      return;
    }
    if (!hasVisibleTest) {
      setError("Include at least 1 visible sample test case.");
      return;
    }
    if (combinedTestBytes > MAX_COMBINED_BYTES) {
      setError(`Combined test size exceeds ${MAX_COMBINED_BYTES} UTF-8 bytes (128 KiB).`);
      return;
    }

    const parsedTopics = topicsInput
      .split(",")
      .map((s) =>
        s
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "")
      )
      .filter((s) => s.length > 0)
      .slice(0, 5);

    setIsSubmitting(true);
    try {
      const created = await problemApi.createCustom({
        title: title.trim(),
        statementMd: statementMd.trim(),
        constraintsMd: constraintsMd.trim(),
        difficulty,
        topics: parsedTopics.length > 0 ? parsedTopics : ["custom"],
        tests: tests.map((t) => ({
          input: t.input,
          expected: t.expected,
          isHidden: t.isHidden,
          timeLimitMs: 2000,
        })),
      });
      resetForm();
      onOpenChange(false);
      onCreated(created);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to save custom problem."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent
        data-testid="custom-problem-modal"
        className="sm:max-w-2xl overscroll-contain"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <ModalHeader>
            <ModalTitle>Create Custom Problem</ModalTitle>
            <ModalDescription>
              Private to your account until attached to an interview room. Hidden tests
              never leave the server for candidates.
            </ModalDescription>
          </ModalHeader>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/10 p-3 text-xs text-destructive-text"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label
                htmlFor="custom-problem-title"
                className="block text-xs font-medium text-text-secondary"
              >
                Title
              </label>
              <input
                id="custom-problem-title"
                type="text"
                placeholder="e.g. Spiral Matrix Sum"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                required
                disabled={isSubmitting}
                className="flex h-10 w-full rounded-md border border-border-input bg-surface px-3 text-sm text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="custom-problem-difficulty"
                className="block text-xs font-medium text-text-secondary"
              >
                Difficulty
              </label>
              <select
                id="custom-problem-difficulty"
                value={difficulty}
                onChange={(e) =>
                  setDifficulty(e.target.value as "easy" | "medium" | "hard")
                }
                disabled={isSubmitting}
                className="flex h-10 w-full rounded-md border border-border-input bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="custom-problem-topics"
              className="block text-xs font-medium text-text-secondary"
            >
              Topics (comma-separated, up to 5)
            </label>
            <input
              id="custom-problem-topics"
              type="text"
              placeholder="arrays, sliding-window, strings"
              value={topicsInput}
              onChange={(e) => setTopicsInput(e.target.value)}
              disabled={isSubmitting}
              className="flex h-10 w-full rounded-md border border-border-input bg-surface px-3 text-sm text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="custom-problem-statement"
                className="font-medium text-text-secondary"
              >
                Statement (Markdown)
              </label>
              <span
                className={`font-mono tabular-nums ${
                  statementBytes > MAX_STATEMENT_BYTES
                    ? "text-destructive-text"
                    : "text-text-subtle"
                }`}
              >
                {statementBytes} / {MAX_STATEMENT_BYTES} B
              </span>
            </div>
            <textarea
              id="custom-problem-statement"
              data-testid="custom-problem-statement"
              rows={4}
              value={statementMd}
              onChange={(e) => setStatementMd(e.target.value)}
              placeholder="Read n from stdin followed by n integers..."
              required
              disabled={isSubmitting}
              className="w-full rounded-lg border border-border-input bg-canvas p-2.5 text-xs font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="custom-problem-constraints"
              className="block text-xs font-medium text-text-secondary"
            >
              Constraints (optional Markdown)
            </label>
            <textarea
              id="custom-problem-constraints"
              rows={2}
              value={constraintsMd}
              onChange={(e) => setConstraintsMd(e.target.value)}
              placeholder="- 1 <= n <= 10^5"
              disabled={isSubmitting}
              className="w-full rounded-lg border border-border-input bg-canvas p-2.5 text-xs font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          {/* Tests editor */}
          <div className="space-y-2.5 pt-2 border-t border-border-subtle">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-xs font-semibold text-text-primary">
                  Test cases ({tests.length}/25)
                </h3>
                <p
                  className={`text-[11px] font-mono tabular-nums ${
                    combinedTestBytes > MAX_COMBINED_BYTES
                      ? "text-destructive-text"
                      : "text-text-subtle"
                  }`}
                >
                  {Math.round(combinedTestBytes / 1024)} / 128 KiB combined UTF-8
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => addTest(false)}
                  disabled={tests.length >= 25 || isSubmitting}
                  className="h-7 px-2 text-xs gap-1"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Sample
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => addTest(true)}
                  disabled={tests.length >= 25 || isSubmitting}
                  data-testid="add-hidden-test-button"
                  className="h-7 px-2 text-xs gap-1"
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Hidden
                </Button>
              </div>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto overscroll-contain pr-1">
              {tests.map((test, idx) => {
                const inBytes = byteLen(test.input);
                const expBytes = byteLen(test.expected);
                const over = inBytes > MAX_FIELD_BYTES || expBytes > MAX_FIELD_BYTES;
                return (
                  <div
                    key={idx}
                    data-testid={`custom-test-row-${idx}`}
                    className="rounded-lg border border-border-subtle bg-surface-subtle p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => updateTest(idx, { isHidden: !test.isHidden })}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-0.5 text-[11px] font-medium text-text-primary hover:border-primary/40 cursor-pointer"
                      >
                        {test.isHidden ? (
                          <>
                            <Lock className="h-3 w-3 text-warning" aria-hidden="true" />
                            Hidden
                          </>
                        ) : (
                          <>
                            <Eye className="h-3 w-3 text-success" aria-hidden="true" />
                            Visible sample
                          </>
                        )}
                      </button>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-mono tabular-nums ${over ? "text-destructive-text" : "text-text-subtle"}`}
                        >
                          {inBytes + expBytes} B
                        </span>
                        {tests.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeTest(idx)}
                            aria-label={`Remove test ${idx + 1}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-destructive-text hover:bg-destructive/10 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <textarea
                        rows={2}
                        aria-label={`Test ${idx + 1} stdin input`}
                        data-testid={`custom-test-input-${idx}`}
                        placeholder="stdin input"
                        value={test.input}
                        onChange={(e) => updateTest(idx, { input: e.target.value })}
                        disabled={isSubmitting}
                        className="w-full rounded border border-border-input bg-canvas p-2 text-xs font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <textarea
                        rows={2}
                        aria-label={`Test ${idx + 1} expected output`}
                        data-testid={`custom-test-expected-${idx}`}
                        placeholder="expected stdout"
                        value={test.expected}
                        onChange={(e) => updateTest(idx, { expected: e.target.value })}
                        disabled={isSubmitting}
                        className="w-full rounded border border-border-input bg-canvas p-2 text-xs font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <ModalFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={isSubmitting}
              data-testid="custom-problem-submit"
            >
              Save Custom Problem
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
