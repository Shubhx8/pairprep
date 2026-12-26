import type { FC } from "react";
import { formatTimerLabel, type InterviewStateDto } from "@pairprep/shared/interview";
import { Button } from "../ui/Button.js";
import {
  Clock,
  CheckCircle2,
  Play,
  Shield,
  UserCheck,
  Lock,
  ArrowRight,
} from "lucide-react";

export interface InterviewLobbyProps {
  role: "interviewer" | "candidate" | string;
  interview: InterviewStateDto;
  hasCandidate: boolean;
  isBusy: boolean;
  error?: string | null;
  onToggleReady: (ready: boolean) => void;
  onStartInterview: () => void;
}

export const InterviewLobby: FC<InterviewLobbyProps> = ({
  role,
  interview,
  hasCandidate,
  isBusy,
  error,
  onToggleReady,
  onStartInterview,
}) => {
  const isInterviewer = role === "interviewer";
  const isCandidate = role === "candidate";
  const timeLabel = formatTimerLabel(interview.timeLimitSec * 1000);
  const canStart = isInterviewer && hasCandidate && interview.candidateReady;

  return (
    <section
      data-testid="interview-lobby"
      aria-label="Interview lobby"
      className="border-b border-border-subtle bg-surface px-3 py-3 sm:px-4 shrink-0"
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* Session Spec Rail */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* Role Identity Pill */}
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
              {isInterviewer ? (
                <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="capitalize">{role}</span>
            </span>

            {/* Duration Hero Stat */}
            <span
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs font-mono font-semibold text-text-primary tabular-nums"
              title="Scheduled interview duration"
            >
              <Clock
                className="h-3.5 w-3.5 text-text-secondary shrink-0"
                aria-hidden="true"
              />
              <span>{timeLabel}</span>
            </span>

            {/* Candidate Editor Lock Reassurance */}
            {isCandidate && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs text-text-secondary">
                <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Editor locked until start</span>
              </span>
            )}
          </div>

          {/* Deliberate 2-Step Handoff Progress Track */}
          <div
            className="hidden sm:block h-4 w-px bg-border-subtle shrink-0"
            aria-hidden="true"
          />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              data-testid="lobby-ready-status"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors duration-150 ${
                interview.candidateReady
                  ? "border-success/40 bg-success/10 text-success"
                  : "border-border-subtle bg-surface-subtle text-text-secondary"
              }`}
            >
              {interview.candidateReady ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    hasCandidate
                      ? "bg-warning motion-safe:animate-pulse"
                      : "bg-text-subtle/50"
                  }`}
                  aria-hidden="true"
                />
              )}
              <span>
                {!hasCandidate
                  ? "Waiting for candidate"
                  : interview.candidateReady
                    ? "Candidate ready"
                    : "Candidate not ready"}
              </span>
            </span>

            <ArrowRight
              className="h-3.5 w-3.5 text-text-subtle shrink-0 hidden sm:inline"
              aria-hidden="true"
            />

            <span
              className={`hidden sm:inline-flex items-center gap-1 text-xs font-medium ${
                canStart ? "text-primary" : "text-text-subtle"
              }`}
            >
              <Play className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{canStart ? "Ready to start" : "Start pending"}</span>
            </span>
          </div>
        </div>

        {/* Deliberate Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          {isCandidate && (
            <Button
              type="button"
              size="sm"
              variant={interview.candidateReady ? "outline" : "primary"}
              data-testid="candidate-ready-toggle"
              aria-pressed={interview.candidateReady}
              disabled={isBusy}
              onClick={() => onToggleReady(!interview.candidateReady)}
              className="w-full sm:w-auto gap-1.5 text-xs h-8 px-3.5 enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{interview.candidateReady ? "Ready (Undo)" : "I'm Ready"}</span>
            </Button>
          )}

          {isInterviewer && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              data-testid="start-interview-button"
              disabled={!canStart || isBusy}
              onClick={onStartInterview}
              title={
                !hasCandidate
                  ? "Waiting for a candidate to join"
                  : !interview.candidateReady
                    ? "Candidate must click Ready first"
                    : "Start the interview and begin the server countdown"
              }
              className="w-full sm:w-auto gap-1.5 text-xs h-8 px-3.5 enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            >
              <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Start Interview</span>
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive-text"
        >
          {error}
        </p>
      )}
    </section>
  );
};

export default InterviewLobby;
