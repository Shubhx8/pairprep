import express, { Request, Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { Server, createServer } from "node:http";
import { config } from "./config.js";
import { resolveAppVersion } from "./version.js";
import { getTrustProxyFn } from "./config/proxyTrust.js";
import { requestLogger, rootLogger } from "./middleware/logger.js";
import {
  captureServerException,
  flushSentry,
  initSentry,
} from "./observability/sentry.js";
import { registerRuntimeGaugeProviders } from "./observability/runtimeMetrics.js";
import { telemetryRouter } from "./routes/telemetry.js";
import { adminRouter } from "./routes/admin.js";
import { createSessionMiddleware } from "./middleware/session.js";
import passport from "passport";
import "./auth/passport.js";
import { csrfProtection } from "./middleware/csrf.js";
import { authRateLimiter } from "./middleware/authRateLimiter.js";
import { apiRateLimiter } from "./middleware/rateLimiter.js";
import { validateContentType } from "./middleware/contentType.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFoundHandler.js";
import { identify } from "./middleware/identity.js";
import { startArchiveJob, stopArchiveJob } from "./services/archiveJob.js";
import { authRouter } from "./routes/auth.js";
import { meRouter } from "./routes/me.js";
import { attachSyncServer, SyncServerInstance } from "./sync/hocuspocus.js";
import { syncRegistry } from "./sync/syncRegistry.js";
import { attachSocketServer, SocketServerInstance } from "./events/socketServer.js";
import { roomsRouter, setAuthorshipShareTokenVerifier } from "./routes/rooms.js";
import { replayRouter, setReplayShareTokenVerifier } from "./routes/replay.js";
import { scorecardsRouter } from "./routes/scorecards.js";
import { verifySummaryShareToken } from "./services/summaryShareService.js";
import { interviewsRouter } from "./routes/interviews.js";
import { problemsRouter } from "./routes/problems.js";
import { defaultRunQueue, getDefaultRunnerClient, runsRouter } from "./routes/runs.js";
import { submissionsRouter } from "./routes/submissions.js";
import { interviewTimerService } from "./services/interviewTimerService.js";
import {
  getDatabaseStatus,
  connectDatabase,
  disconnectDatabase,
  verifyRequiredDatabaseIndexes,
} from "./db/connection.js";
import {
  PingResponse,
  PingResponseSchema,
  HealthResponse,
  HealthResponseSchema,
} from "@pairprep/shared";

const app = express();
const PORT = config.PORT;

// Trust proxy compiled using centralized reverse proxy configuration (Caddy on Azure VM per AD-1)
app.set("trust proxy", getTrustProxyFn());

// Structured JSON request logging & X-Request-Id tagging mounted FIRST
// Ensures all requests (including rate-limited, rejected CORS, and oversized bodies) are tagged and logged
app.use(requestLogger);

// Security headers with Helmet: CSP set to report-only mode for Monaco editor compatibility
app.use(
  helmet({
    contentSecurityPolicy: {
      reportOnly: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "ws:", "wss:"],
        frameAncestors: ["'none'"],
      },
    },
  })
);

// Allow ONLY the static same-origin /landing-page/* bundle to be framed inside '/'
app.use("/landing-page", (_req, res, next) => {
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader(
    "Content-Security-Policy-Report-Only",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'"
  );
  next();
});

// Global IP-based rate limiting (100 requests per minute per IP, configurable)
app.use(apiRateLimiter);

// CORS allowlist strictly allowing configured dev origins or production site origin
const allowedOrigins =
  config.NODE_ENV === "production"
    ? [config.SITE_ORIGIN]
    : [
        config.SITE_ORIGIN,
        config.CLIENT_ORIGIN,
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
      ].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like curl, server-to-server, or same-origin)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);

// Content-Type validation and strict JSON payload size limits
// (192 KB on /run, 256 KB on /run-samples and POST /problems for PB-4 128 KiB tests + 16 KiB statement, 100 KB elsewhere)
app.use(validateContentType);
app.post(
  "/api/v1/telemetry/client-error",
  express.json({ limit: "8kb", inflate: false })
);
app.use(
  /^\/api\/v1\/rooms\/[^/]+\/run-samples$/,
  express.json({ limit: "256kb", inflate: false })
);
app.use(
  /^\/api\/v1\/rooms\/[^/]+\/run$/,
  express.json({ limit: "192kb", inflate: false })
);
app.post("/api/v1/problems", express.json({ limit: "256kb", inflate: false }));
app.use(express.json({ limit: "100kb", inflate: false }));
app.use(cookieParser());

// PRD 8.4 / 13.1 / OBS-4 & T03: Stateless healthcheck endpoint returning { status, uptimeSec, version, db, sandbox, queue }
// Placed BEFORE sessionMiddleware and rate limiters so health probes never set cookies or create sessions
app.get("/healthz", async (_req: Request, res: Response) => {
  const uptimeSec = Math.round(process.uptime() * 100) / 100;
  const runnerClient = config.RUNNER_ENABLED ? getDefaultRunnerClient() : null;
  const sandbox = runnerClient ? await runnerClient.health() : "unavailable";
  const gitSha = config.GIT_SHA?.trim();
  const dbStatus = getDatabaseStatus();
  const healthData: HealthResponse = {
    status: "ok",
    uptimeSec,
    version: resolveAppVersion(),
    ...(gitSha ? { gitSha } : {}),
    db: dbStatus,
    sandbox,
    queue: defaultRunQueue.getStats(),
  };

  const validated = HealthResponseSchema.parse(healthData);
  const isHealthy =
    dbStatus === "ok" &&
    (config.NODE_ENV !== "production" ||
      !config.RUNNER_ENABLED ||
      sandbox === "ok" ||
      sandbox === "busy");
  res.status(isHealthy ? 200 : 503).json(validated);
});

// Stateless smoke ping endpoint
app.get("/api/ping", (_req: Request, res: Response) => {
  const responseData: PingResponse = {
    status: "ok",
    message: "PairPrep backend & shared Zod schemas wired successfully",
    timestamp: new Date().toISOString(),
    environment:
      (process.env["NODE_ENV"] as PingResponse["environment"]) || "development",
  };

  const validated = PingResponseSchema.parse(responseData);
  res.json(validated);
});

// PRD 6.1 / T04 Exact Middleware Chain:
// 1. authRateLimiter mounted on /api/v1/auth BEFORE sessionMiddleware to prevent database session spam
app.use("/api/v1/auth", authRateLimiter);

// 2. sessionMiddleware mounted strictly on /api routes
app.use("/api", createSessionMiddleware());

// 3. passport.initialize()
app.use("/api", passport.initialize());

// 4. passport.session()
app.use("/api", passport.session());

// Identity middleware: populates req.principal, req.userId, and req.isGuest
app.use("/api", identify);

// 5. csrfProtection (rejects untrusted state-changing requests with 403 CSRF_REJECTED)
app.use("/api", csrfProtection);

// 5a. Option B same-origin browser error relay (works authenticated & unauthenticated)
app.use("/api/v1/telemetry", telemetryRouter);

// 5b. Owner-admin moderation & status routes (PRD SEC-7; reused pattern by T31 MET-1)
app.use("/api/v1/admin", adminRouter);

// 6. authRouter
app.use("/api/v1/auth", authRouter);

// 7. meRouter
app.use("/api/v1/me", meRouter);

// 8. roomsRouter (fine-grained authorization handled per route within router)
app.use("/api/v1/rooms", roomsRouter);

// 8.1 replayRouter (RP-2, RP-5, RP-6 paginated replay & compacted snapshot loader)
app.use("/api/v1/rooms", replayRouter);

// 8.2 scorecardsRouter (SC-1..SC-5, CONC-3, RP-5 shareable summary & reflection)
setAuthorshipShareTokenVerifier(verifySummaryShareToken);
setReplayShareTokenVerifier(verifySummaryShareToken);
app.use("/api/v1", scorecardsRouter);

// 8a. interviewsRouter (INT-2, INT-3, INT-7, UIX-9 lifecycle controls)
app.use("/api/v1/rooms", interviewsRouter);

// 8b. problemsRouter (PB-1..PB-2 read-only bank API; never exposes hidden tests)
app.use("/api/v1/problems", problemsRouter);

// 9. runsRouter (POST /api/v1/rooms/:slug/run and GET /api/v1/runs/:id)
app.use("/api/v1", runsRouter);

// 9b. submissionsRouter (POST /rooms/:slug/submit, GET /rooms/:slug/submissions, GET /submissions/:id)
app.use("/api/v1", submissionsRouter);

// Root smoke test endpoint
app.get("/", (_req: Request, res: Response) => {
  res.send("Hello from PairPrep Backend!");
});

// Central 404 handler for unknown routes
app.use(notFoundHandler);

// Central error handler enforcing standard { error: { code, message, requestId } } format
app.use(errorHandler);

/**
 * Attaches graceful shutdown signal listeners to an HTTP server instance.
 * Closes idle keep-alive connections, drains in-flight requests (up to 10s),
 * guards against duplicate signal invocations, and exits code 0.
 */
export function setupGracefulShutdown(
  server: Server,
  onShutdown?: () => Promise<void> | void
): { handleShutdown: (signal: string) => Promise<void> } {
  let isShuttingDown = false;
  let shutdownPromise: Promise<void> | null = null;

  const handleShutdown = (signal: string): Promise<void> => {
    if (isShuttingDown) {
      rootLogger.warn(
        { signal },
        "Shutdown already in progress. Ignoring duplicate signal."
      );
      return shutdownPromise ?? Promise.resolve();
    }
    isShuttingDown = true;

    rootLogger.info(
      { signal },
      "Graceful shutdown signal received. Stopping new connections..."
    );

    // Close idle keep-alive connections immediately (Node 19+)
    const closeIdle = () => {
      if (
        typeof (server as unknown as { closeIdleConnections?: () => void })
          .closeIdleConnections === "function"
      ) {
        (
          server as unknown as { closeIdleConnections: () => void }
        ).closeIdleConnections();
      }
    };

    closeIdle();
    const idleInterval = setInterval(closeIdle, 25);
    idleInterval.unref();

    stopArchiveJob();
    interviewTimerService.stop();

    shutdownPromise = (async () => {
      // 1. Initiate onShutdown (sync server drain & persistence flush) concurrently
      // with server.close() so active WebSockets close and do not deadlock server.close()
      const syncShutdownPromise = onShutdown
        ? Promise.resolve(onShutdown())
        : Promise.resolve();

      // 2. Initiate HTTP server closure to stop accepting new HTTP requests
      const serverClosePromise = new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });

      // Force close after 10 seconds max if requests or flush are hanging
      const timeout = setTimeout(() => {
        rootLogger.error("Shutdown timed out after 10s. Forcing exit.");
        process.exit(1);
      }, 10000);
      timeout.unref();

      try {
        await Promise.all([syncShutdownPromise, serverClosePromise]);
        clearTimeout(timeout);
        clearInterval(idleInterval);

        // 3. Disconnect MongoDB only after all sync persistence writes and in-flight HTTP requests complete
        await disconnectDatabase();
        await flushSentry(2000);
        rootLogger.info(
          "All in-flight requests and sync updates completed. Exiting cleanly."
        );
        process.exit(0);
      } catch (err) {
        clearTimeout(timeout);
        clearInterval(idleInterval);
        rootLogger.error({ err }, "Error during cleanup shutdown tasks");
        process.exit(1);
      }
    })();

    return shutdownPromise;
  };

  process.once("SIGTERM", () => {
    void handleShutdown("SIGTERM");
  });
  process.once("SIGINT", () => {
    void handleShutdown("SIGINT");
  });

  return { handleShutdown };
}

export interface BootstrapResult {
  server: Server;
  syncServer: SyncServerInstance;
  socketServer: SocketServerInstance;
  handleShutdown: (signal: string) => Promise<void>;
}

/**
 * Executes the authoritative 10-step server bootstrap lifecycle:
 * 1. Initialize configuration (loaded via config.js)
 * 2. Connect to MongoDB
 * 3. Initialize/provision required database indexes (via Mongoose model init)
 * 4. Verify physical MongoDB indexes directly via driver catalog
 * 5. Initialize application jobs requiring database (startArchiveJob)
 * 6. Construct HTTP server without listening
 * 7. Attach sync server and WebSocket upgrade handler
 * 8. Register graceful shutdown handlers
 * 9. Start listening for HTTP traffic
 * 10. Report application readiness
 * Fails fast with descriptive error if database connection or index verification fails.
 */
export async function bootstrapServer(
  port = PORT,
  mongoUri = config.MONGODB_URI,
  dbOptions?: {
    maxRetries?: number;
    initialDelayMs?: number;
    maxDelayMs?: number;
  }
): Promise<BootstrapResult> {
  // 1. Initialize configuration (already loaded via config import) and Sentry sender
  initSentry();

  if (process.env["NODE_ENV"] !== "test") {
    let handlingUncaught = false;
    process.on("unhandledRejection", (reason) => {
      rootLogger.error({ err: reason }, "Unhandled promise rejection");
      captureServerException(reason, { source: "unhandledRejection" });
    });
    process.once("uncaughtException", (err) => {
      if (handlingUncaught) return;
      handlingUncaught = true;
      rootLogger.fatal({ err }, "Uncaught exception; flushing Sentry and exiting");
      captureServerException(err, { source: "uncaughtException", level: "fatal" });
      const timer = new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 2000);
        t.unref();
      });
      void Promise.race([flushSentry(2000), timer]).finally(() => process.exit(1));
    });
  }

  // 2. Connect to MongoDB
  if (mongoUri) {
    await connectDatabase(mongoUri, dbOptions);

    // 3 & 4. Initialize and physically verify required MongoDB indexes
    await verifyRequiredDatabaseIndexes();

    // 5. Initialize application jobs that require the database
    startArchiveJob();
  }

  // 6. Construct the HTTP server without listening
  const httpServer = createServer(app);

  // 7. Attach the sync server and upgrade handler
  const syncServer = attachSyncServer(httpServer);

  // 8. Attach the Socket.IO room events server
  const socketServer = attachSocketServer(httpServer);

  // 8a. Wire lazy live-gauge providers into leaf runtimeMetrics module (OBS-5)
  registerRuntimeGaugeProviders({
    getActiveRooms: () => syncRegistry.getActiveRoomCount(),
    getActiveSyncConnections: () => syncRegistry.getActiveConnectionCount(),
    getActiveSocketConnections: () => socketServer.io.engine?.clientsCount ?? 0,
    getQueueStats: () => defaultRunQueue.getStats(),
  });

  // 8b. Start interview timer sweeper & recover live timers strictly AFTER Socket.IO attaches
  if (mongoUri) {
    await interviewTimerService.start();
  }

  // 9. Register graceful shutdown handlers
  const { handleShutdown } = setupGracefulShutdown(httpServer, async () => {
    interviewTimerService.stop();
    await Promise.allSettled([
      defaultRunQueue.shutdown(),
      syncServer.drainAndShutdown(),
      socketServer.close(),
    ]);
  });

  // 10. Start listening for HTTP traffic
  await new Promise<void>((resolve, reject) => {
    httpServer.listen(port, () => resolve());
    httpServer.once("error", reject);
  });

  // 11. Report application readiness
  rootLogger.info(
    { port, env: config.NODE_ENV },
    `[PairPrep Server] running on http://localhost:${port}`
  );

  return { server: httpServer, syncServer, socketServer, handleShutdown };
}

let server: Server | undefined;

if (process.env["NODE_ENV"] !== "test") {
  bootstrapServer().then(
    (res) => {
      server = res.server;
    },
    (err) => {
      rootLogger.fatal(
        { err },
        "Fatal error during server bootstrap; terminating process"
      );
      process.exit(1);
    }
  );
}

export { server };
export default app;
