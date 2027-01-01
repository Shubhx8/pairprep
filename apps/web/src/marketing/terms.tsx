import { useEffect } from "react";
import { Link } from "react-router-dom";
import { MarketingPage } from "./page.js";

export default function TermsPage() {
  useEffect(() => {
    document.title = "Terms of Service · PairPrep";
  }, []);

  return (
    <MarketingPage title="Terms of Service">
      <p className="mt-3 text-sm text-muted-foreground">Last updated: January 1, 2027</p>

      <div className="mt-8 max-w-2xl space-y-6 text-base leading-relaxed text-muted-foreground">
        <div>
          <h2 className="text-foreground font-medium text-lg">1. Service Purpose</h2>
          <p className="mt-2">
            PairPrep is an educational collaborative platform designed for technical
            interview preparation, peer pair programming, and coding practice.
          </p>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            2. Authentication &amp; Cookies
          </h2>
          <p className="mt-2">
            Authentication is passwordless via Google and GitHub OAuth 2.0. Stored account
            data is strictly limited to display name, email (if provided), and avatar.
            Sessions rely on two first-party httpOnly cookies:
          </p>
          <ul className="mt-2 list-disc pl-5 space-y-1">
            <li>
              <code className="text-foreground font-mono text-xs">pairprep.sid</code>:
              Signed-in user sessions with a 7-day rolling inactivity lifetime.
            </li>
            <li>
              <code className="text-foreground font-mono text-xs">pairprep.guest</code>:
              Temporary single-room guest access with a 7-day TTL expiry (or until joining
              another room).
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            3. Privacy, Persistence &amp; Error Telemetry
          </h2>
          <p className="mt-2">
            Room code, chat, replay logs (compacted after 30 days), interview scorecards,
            revocable share links (stored as SHA-256 hashes), and private candidate
            reflections are stored to operate the service. Rooms (not accounts) are
            archived after 30 days of inactivity. Source code, chat, cookies, and share
            tokens are never written to server logs or same-origin error telemetry. See
            our{" "}
            <Link
              to="/privacy"
              className="text-primary font-medium underline underline-offset-4 hover:text-primary/80"
            >
              Privacy Policy
            </Link>{" "}
            for full details.
          </p>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            4. Acceptable Use, Sandboxing &amp; Moderation
          </h2>
          <p className="mt-2">
            Code execution runs inside isolated, disposable containers with strict CPU,
            memory, time, process, and network constraints. You agree not to attempt to
            compromise the sandbox, probe internal infrastructure, extract hidden test
            cases, or abuse other participants.
          </p>
          <p className="mt-2">
            Room owners and interviewers may temporarily kick (15-minute cooldown) or
            permanently ban participants from their rooms. For platform-level abuse or
            security violations, PairPrep administrators may disable accounts and
            immediately revoke active sessions, Socket.IO connections, and real-time
            editor connections.
          </p>
        </div>

        <div>
          <h2 className="text-foreground font-medium text-lg">
            5. Self-Service Account Deletion &amp; Contact
          </h2>
          <p className="mt-2">
            Signed-in users can permanently delete their account at any time from{" "}
            <strong className="text-foreground font-medium">
              Profile Settings → Delete Account
            </strong>{" "}
            (<code className="text-foreground font-mono text-xs">DELETE /api/v1/me</code>
            ). Deletion immediately removes your profile, sessions, and owned rooms,
            anonymizes contributions in other owners&apos; rooms as &ldquo;Deleted
            User,&rdquo; and ages out of encrypted off-VM backups within 30 days. For
            assistance or inquiries, contact us via{" "}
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
