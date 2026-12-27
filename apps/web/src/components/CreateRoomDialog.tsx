import { useState, useEffect, useCallback, useRef, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
} from "./ui/Modal.js";
import { Button } from "./ui/Button.js";
import { Input } from "./ui/Input.js";
import { apiClient, ApiClientError, problemApi } from "../lib/apiClient.js";
import type { RoomDto, RoomType, SupportedLanguage } from "@pairprep/shared";
import {
  Code2,
  Sparkles,
  AlertCircle,
  Clock,
  UserCheck,
  Tag,
  X,
  Search,
  Check,
} from "lucide-react";

interface ProblemOption {
  id: string;
  slug: string;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  topics?: string[];
}

const TIME_LIMIT_PRESETS_MIN = [15, 30, 45, 60, 90] as const;

const DIFFICULTY_STYLES: Record<ProblemOption["difficulty"], string> = {
  easy: "border-success/35 bg-success/10 text-success",
  medium: "border-warning/40 bg-warning/10 text-warning",
  hard: "border-destructive/40 bg-destructive/10 text-destructive-text",
};

function parseTimeLimitMin(raw: string): number {
  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed)) return 45;
  return Math.min(180, Math.max(5, Math.round(parsed)));
}

function formatMinutesPreview(raw: string): string {
  const safeMin = parseTimeLimitMin(raw);
  const h = Math.floor(safeMin / 60);
  const m = safeMin % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:00` : `${pad(m)}:00`;
}

export interface CreateRoomDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (room: RoomDto) => void;
  initialRoomType?: RoomType;
  initialProblemId?: string;
  initialTimeLimitMin?: number;
  problemsVersion?: number;
}

export function CreateRoomDialog({
  open,
  onOpenChange,
  onCreated,
  initialRoomType = "practice",
  initialProblemId = "",
  initialTimeLimitMin = 45,
  problemsVersion = 0,
}: CreateRoomDialogProps) {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [roomType, setRoomType] = useState<RoomType>(initialRoomType);
  const [language, setLanguage] = useState<SupportedLanguage>("python");
  const [timeLimitInput, setTimeLimitInput] = useState<string>(
    String(initialTimeLimitMin)
  );
  const [selectedProblemId, setSelectedProblemId] = useState<string>(initialProblemId);
  const [selectedProblemDetail, setSelectedProblemDetail] =
    useState<ProblemOption | null>(null);
  const [problems, setProblems] = useState<ProblemOption[]>([]);
  const [problemsNextCursor, setProblemsNextCursor] = useState<string | null>(null);
  const [problemSearch, setProblemSearch] = useState("");
  const [debouncedProblemSearch, setDebouncedProblemSearch] = useState("");
  const [isLoadingProblems, setIsLoadingProblems] = useState(false);
  const [isLoadingMoreProblems, setIsLoadingMoreProblems] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problemReqIdRef = useRef(0);

  const selectedProblem =
    problems.find((p) => p.id === selectedProblemId) ??
    (selectedProblemDetail?.id === selectedProblemId ? selectedProblemDetail : null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedProblemSearch(problemSearch.trim()), 200);
    return () => clearTimeout(timer);
  }, [problemSearch]);

  // Apply initial launch presets whenever the dialog opens
  useEffect(() => {
    if (!open) return;
    setRoomType(initialRoomType);
    setSelectedProblemId(initialProblemId);
    setTimeLimitInput(String(initialTimeLimitMin));
    setProblemSearch("");
    setDebouncedProblemSearch("");
    setError(null);
  }, [open, initialRoomType, initialProblemId, initialTimeLimitMin]);

  const fetchProblemsPage = useCallback(
    async (cursor?: string) => {
      const reqId = ++problemReqIdRef.current;
      if (cursor) setIsLoadingMoreProblems(true);
      else setIsLoadingProblems(true);
      try {
        const res = await problemApi.list({
          visibility: "all",
          limit: 20,
          ...(debouncedProblemSearch ? { q: debouncedProblemSearch } : {}),
          ...(cursor ? { cursor } : {}),
        });
        if (reqId !== problemReqIdRef.current) return;
        setProblems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setProblemsNextCursor(res.nextCursor);
      } catch {
        // Non-fatal: user can still create a room without a problem attached
      } finally {
        if (reqId === problemReqIdRef.current) {
          setIsLoadingProblems(false);
          setIsLoadingMoreProblems(false);
        }
      }
    },
    [debouncedProblemSearch]
  );

  // Fetch problem bank page (debounced server search, limit=20)
  useEffect(() => {
    if (!open) return;
    void fetchProblemsPage();
  }, [open, problemsVersion, fetchProblemsPage]);

  // Hydrate single pre-filled problem if it's beyond page 1
  useEffect(() => {
    if (!open || !selectedProblemId) {
      setSelectedProblemDetail(null);
      return;
    }
    if (problems.some((p) => p.id === selectedProblemId)) return;
    let cancelled = false;
    problemApi
      .get(selectedProblemId)
      .then((p) => {
        if (!cancelled) {
          setSelectedProblemDetail({
            id: p.id,
            slug: p.slug,
            title: p.title,
            difficulty: p.difficulty,
            topics: p.topics,
          });
        }
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedProblemId, problems]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    const idempotencyKey = crypto.randomUUID();
    const clampedMin = parseTimeLimitMin(timeLimitInput);
    setTimeLimitInput(String(clampedMin));

    try {
      const payload: Record<string, unknown> = {
        title:
          title.trim() ||
          (roomType === "interview" ? "Mock Coding Interview" : "Practice Session"),
        language,
        type: roomType,
      };
      if (selectedProblemId) {
        payload.problemId = selectedProblemId;
      }
      if (roomType === "interview") {
        payload.timeLimitSec = clampedMin * 60;
      }

      const res = await apiClient.post<{ room: RoomDto; currentMember: unknown }>(
        "/rooms",
        payload,
        { idempotencyKey }
      );

      onOpenChange(false);
      setTitle("");
      setSelectedProblemId("");
      onCreated?.(res.room);
      navigate(`/r/${res.room.slug}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 429 && err.retryAfterSec) {
          setError(
            `Rate limit reached. Please wait ${err.retryAfterSec}s before creating another room.`
          );
        } else {
          setError(err.message);
        }
      } else {
        setError("An unexpected error occurred while creating the room.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-lg overscroll-contain">
        <form onSubmit={handleSubmit} className="space-y-5">
          <ModalHeader>
            <div className="inline-flex items-center gap-1.5 text-primary mb-1">
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em]">
                {roomType === "interview" ? "Structured 1:1 Round" : "Instant Workspace"}
              </span>
            </div>
            <ModalTitle>
              {roomType === "interview"
                ? "Create an Interview Room"
                : "Create a Practice Room"}
            </ModalTitle>
            <ModalDescription>
              {roomType === "interview"
                ? "Run a calm, timed mock interview with a pre-start lobby, live countdown, and server-enforced editor controls."
                : "Launch a shared collaborative workspace with an unguessable invite link."}
            </ModalDescription>
          </ModalHeader>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/10 p-3 text-xs text-destructive-text"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-4">
            {/* Tactile Segmented Mode Selector (concentric radii: rounded-xl p-1 -> rounded-lg) */}
            <div>
              <span className="block text-xs font-medium text-text-secondary mb-2">
                Room mode
              </span>
              <div
                role="radiogroup"
                aria-label="Room mode"
                className="grid grid-cols-2 gap-1 rounded-xl border border-border-subtle bg-surface-subtle p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomType === "practice"}
                  data-testid="room-mode-practice"
                  onClick={() => setRoomType("practice")}
                  className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    roomType === "practice"
                      ? "border-primary/35 bg-surface text-text-primary shadow-xs"
                      : "border-transparent bg-transparent text-text-secondary hover:text-text-primary hover:bg-surface-hover/60"
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors duration-150 ${
                      roomType === "practice"
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border-subtle bg-surface text-text-subtle"
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold leading-tight">
                      Practice
                    </span>
                    <span className="block text-[11px] text-text-subtle truncate mt-0.5">
                      Open pair coding
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={roomType === "interview"}
                  data-testid="room-mode-interview"
                  onClick={() => setRoomType("interview")}
                  className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    roomType === "interview"
                      ? "border-primary/35 bg-surface text-text-primary shadow-xs"
                      : "border-transparent bg-transparent text-text-secondary hover:text-text-primary hover:bg-surface-hover/60"
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors duration-150 ${
                      roomType === "interview"
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border-subtle bg-surface text-text-subtle"
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold leading-tight">
                      Interview
                    </span>
                    <span className="block text-[11px] text-text-subtle truncate mt-0.5">
                      Timed 1:1 session
                    </span>
                  </span>
                </button>
              </div>
            </div>

            <Input
              id="room-title"
              label="Room Title (Optional)"
              placeholder={
                roomType === "interview"
                  ? "e.g. Arrays & Sliding Window Round"
                  : "e.g. Binary Search Tree Practice"
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
              helperText="Leave blank for a clean default name."
              disabled={isSubmitting}
            />

            {/* Language Selector */}
            <div>
              <label
                htmlFor="room-language"
                className="block text-xs font-medium text-text-secondary mb-2"
              >
                Programming language
              </label>
              <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-border-subtle bg-surface-subtle p-1">
                {[
                  { id: "python", label: "Python" },
                  { id: "javascript", label: "JavaScript" },
                  { id: "cpp", label: "C++" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLanguage(item.id as SupportedLanguage)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 px-2.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      language === item.id
                        ? "border-primary/35 bg-surface text-primary shadow-xs"
                        : "border-transparent bg-transparent text-text-secondary hover:bg-surface-hover/60 hover:text-text-primary"
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Problem Picker (searchable + paginated for 150+ problems) */}
            <div className="rounded-xl border border-border-subtle bg-surface-subtle/60 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="interview-problem-select"
                  className="block text-xs font-medium text-text-secondary"
                >
                  Problem bank (optional)
                </label>
                {selectedProblem && (
                  <button
                    type="button"
                    onClick={() => setSelectedProblemId("")}
                    className="inline-flex items-center gap-0.5 text-[11px] text-text-subtle hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    Clear
                  </button>
                )}
              </div>

              {selectedProblem && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/30 bg-surface px-2.5 py-2">
                  <span
                    className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      DIFFICULTY_STYLES[selectedProblem.difficulty]
                    }`}
                  >
                    {selectedProblem.difficulty}
                  </span>
                  <span className="text-xs font-medium text-text-primary truncate">
                    {selectedProblem.title}
                  </span>
                  {(selectedProblem.topics ?? []).slice(0, 3).map((topic) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] text-text-secondary"
                    >
                      <Tag className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      {topic}
                    </span>
                  ))}
                </div>
              )}

              <div className="relative">
                <Search
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-subtle pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="interview-problem-select"
                  data-testid="interview-problem-select"
                  type="text"
                  value={problemSearch}
                  onChange={(e) => setProblemSearch(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="Search problems or leave blank..."
                  aria-label="Search problem bank"
                  className="w-full rounded-lg border border-border-input bg-surface pl-8 pr-3 py-1.5 text-xs text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="max-h-36 overflow-y-auto overscroll-contain rounded-lg border border-border-subtle bg-surface divide-y divide-border-subtle">
                <button
                  type="button"
                  onClick={() => setSelectedProblemId("")}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left text-[11px] transition-colors cursor-pointer hover:bg-surface-hover ${
                    selectedProblemId === ""
                      ? "bg-primary/8 text-primary font-medium"
                      : "text-text-secondary"
                  }`}
                >
                  <span>Blank workspace (no problem attached)</span>
                  {selectedProblemId === "" && (
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                </button>
                {isLoadingProblems ? (
                  <p className="px-2.5 py-2 text-[11px] text-text-subtle">
                    Loading problems...
                  </p>
                ) : (
                  <>
                    {problems.map((p) => {
                      const active = selectedProblemId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedProblemId(p.id)}
                          className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer hover:bg-surface-hover ${
                            active ? "bg-primary/8 text-text-primary font-medium" : ""
                          }`}
                        >
                          <span className="truncate">{p.title}</span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0 text-[9px] font-semibold uppercase ${DIFFICULTY_STYLES[p.difficulty]}`}
                          >
                            {p.difficulty}
                          </span>
                        </button>
                      );
                    })}
                    {problemsNextCursor && (
                      <div className="p-1.5 flex justify-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          isLoading={isLoadingMoreProblems}
                          onClick={() => void fetchProblemsPage(problemsNextCursor)}
                          className="h-6 text-[11px]"
                        >
                          Load more
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Interview-only Controls */}
            {roomType === "interview" && (
              <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-subtle/60 p-3.5">
                {/* Time Limit Presets + Custom Input */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label
                      htmlFor="interview-time-limit"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-text-secondary"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Duration</span>
                    </label>
                    <span className="font-mono text-xs font-semibold text-text-primary tabular-nums">
                      {formatMinutesPreview(timeLimitInput)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TIME_LIMIT_PRESETS_MIN.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        data-testid={`time-preset-${preset}`}
                        onClick={() => setTimeLimitInput(String(preset))}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-mono tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          timeLimitInput.trim() === String(preset)
                            ? "border-primary/40 bg-primary/12 text-primary font-semibold"
                            : "border-border-subtle bg-surface text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                        }`}
                      >
                        {preset}m
                      </button>
                    ))}
                    <div className="ml-auto flex items-center gap-1.5">
                      <input
                        id="interview-time-limit"
                        data-testid="interview-time-limit-input"
                        type="number"
                        min={5}
                        max={180}
                        aria-label="Custom time limit in minutes"
                        value={timeLimitInput}
                        onChange={(e) => setTimeLimitInput(e.target.value)}
                        onBlur={() =>
                          setTimeLimitInput(String(parseTimeLimitMin(timeLimitInput)))
                        }
                        disabled={isSubmitting}
                        className="w-16 rounded-lg border border-border-input bg-surface px-2 py-1 text-center text-xs font-mono tabular-nums text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <span className="text-[11px] text-text-subtle">min</span>
                    </div>
                  </div>
                </div>

                <p className="text-[11px] leading-relaxed text-text-subtle">
                  You join as{" "}
                  <span className="font-medium text-text-primary">Interviewer</span>; the
                  first partner to open your link joins as{" "}
                  <span className="font-medium text-text-primary">Candidate</span> (strict
                  1:1 cap). Starter code loads once before anyone connects.
                </p>
              </div>
            )}

            {roomType === "practice" && (
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 text-xs text-text-subtle leading-relaxed">
                <span className="font-medium text-text-primary">Practice mode</span> · Up
                to 6 collaborators with disposable sandbox runs, chat, and live cursors.
              </div>
            )}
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
              data-testid="create-room-submit"
              className="enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            >
              {roomType === "interview" ? "Create Interview" : "Create Room"}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
