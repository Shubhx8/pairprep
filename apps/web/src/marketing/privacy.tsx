import { useEffect } from "react";
import { Link } from "react-router-dom";
import { MarketingPage } from "./page.js";

export default function PrivacyPage() {
  useEffect(() => {
    document.title = "Privacy Policy · PairPrep";
  }, []);

  return (
    <MarketingPage title="Privacy Policy">
      <p className="mt-3 text-sm text-muted-foreground">Last updated: January 1, 2027</p>

      <div className="mt-8 max-w-2xl space-y-6 text-base leading-relaxed text-muted-foreground">
        <div>
          <h2 className="text-foreground font-medium text-lg">
            1. Information We Collect &amp; OAuth Data
          </h2>
          <p className="mt-2">
            When you sign in via Google or GitHub OAuth 2.0, stored account data is
            strictly limited to your display name, email (if provided by your OAuth
            provider), and avatar URL. We never collect, store, or prompt for passwords.
          </p>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            2. Cookies &amp; Session Lifetimes
          </h2>
          <p className="mt-2">
            PairPrep uses two essential first-party, httpOnly, secure cookies strictly for
            authentication and room access:
          </p>
          <ul className="mt-2 list-disc pl-5 space-y-1">
            <li>
              <code className="text-foreground font-mono text-xs">pairprep.sid</code>:
              Signed-in user session with a 7-day rolling inactivity lifetime.
            </li>
            <li>
              <code className="text-foreground font-mono text-xs">pairprep.guest</code>:
              Temporary single-room guest session backed by a guest record with a 7-day
              automatic TTL expiry (joining another room replaces the previous guest
              session).
            </li>
          </ul>
          <p className="mt-2">
            We use zero advertising trackers, third-party analytics scripts, or marketing
            cookies.
          </p>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            3. Sessions, Replay, Scorecards, Share Links &amp; Reflections
          </h2>
          <ul className="mt-2 list-disc pl-5 space-y-1">
            <li>
              <strong className="text-foreground font-medium">
                Room Content &amp; Replay:
              </strong>{" "}
              Code, chat messages, and timestamped Yjs document updates are stored so live
              collaboration and Session Replay work accurately. After 30 days, older
              update logs are compacted into snapshots while preserving starter state.
            </li>
            <li>
              <strong className="text-foreground font-medium">
                Interview Scorecards &amp; Share Links:
              </strong>{" "}
              Interviewer scores and comments are stored for the interview summary. Share
              links store only a SHA-256 hash of the token, may be revoked at any time,
              send <code className="text-foreground font-mono text-xs">noindex</code> and{" "}
              <code className="text-foreground font-mono text-xs">no-referrer</code>{" "}
              headers, and replace human account IDs with opaque aliases (
              <code className="text-foreground font-mono text-xs">author-1</code>,{" "}
              <code className="text-foreground font-mono text-xs">author-2</code>, etc.).
            </li>
            <li>
              <strong className="text-foreground font-medium">
                Private Reflections:
              </strong>{" "}
              Candidate reflections are visible strictly to the author and are never
              included in share-link views.
            </li>
            <li>
              <strong className="text-foreground font-medium">Hidden Test Cases:</strong>{" "}
              Private and bank problem hidden tests are evaluated exclusively server-side
              and are never sent to candidate browsers.
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            4. Operational Logs, First-Party Metrics &amp; Error Telemetry
          </h2>
          <p className="mt-2">
            User source code, chat messages, cookies, share tokens, and raw URL query
            strings are <strong className="text-foreground font-medium">never</strong>{" "}
            written to server logs or error telemetry.
          </p>
          <ul className="mt-2 list-disc pl-5 space-y-1">
            <li>
              Structured JSON operational logs store request metadata (status, latency,
              request ID) and HMAC-hashed user identifiers (not raw emails or raw user
              IDs).
            </li>
            <li>
              Owner-only aggregate product metrics are computed strictly from first-party
              MongoDB records with zero PII and zero third-party analytics SDKs.
            </li>
            <li>
              Crash and unhandled error reports are relayed through our same-origin
              endpoint to Sentry (scrubbed of tokens, cookies, code, chat, and query
              parameters) strictly for reliability debugging.
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            5. Retention, Backups &amp; Self-Service Deletion
          </h2>
          <p className="mt-2">
            Rooms (not accounts) are archived after 30 days of inactivity. You can delete
            your account directly at any time from{" "}
            <strong className="text-foreground font-medium">
              Profile Settings → Delete Account
            </strong>{" "}
            (type <code className="text-foreground font-mono text-xs">DELETE</code> to
            confirm, calling{" "}
            <code className="text-foreground font-mono text-xs">DELETE /api/v1/me</code>
            ). Account deletion immediately cascades across your profile, active sessions,
            owned rooms, and personal records, and anonymizes historical contributions in
            other owners&apos; rooms as &ldquo;Deleted User.&rdquo;
          </p>
          <p className="mt-2">
            Daily encrypted off-VM database backups (AES-256-GCM) are stored in private
            object storage and automatically expire after{" "}
            <strong className="text-foreground font-medium">30 days</strong>, so deleted
            data ages out of backups within 30 days. For additional help, reach us via{" "}
            <Link
              to="/contact"
              className="text-primary font-medium underline underline-offset-4 hover:text-primary/80"
            >
              /contact
            </Link>
            .
          </p>
        </div>
      </div>
    </MarketingPage>
  );
}
