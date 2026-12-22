#!/usr/bin/env node
import console from "node:console";
import { createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, URL } from "node:url";
import { gzipSync } from "node:zlib";
import mongoose from "mongoose";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const webDistDir = path.join(rootDir, "apps", "web", "dist");
const serverEntryPath = path.join(rootDir, "apps", "server", "dist", "index.js");

const E2E_MONGO_URI =
  process.env["E2E_MONGODB_URI"] || "mongodb://127.0.0.1:27017/pairprep_e2e";
const E2E_SESSION_SECRET =
  process.env["E2E_SESSION_SECRET"] ||
  "test_e2e_secret_at_least_32_chars_long_for_security";
const SESSION_COOKIE_NAME = "pairprep.sid";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

const COMPRESSIBLE_EXTS = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg"]);

function validateE2EMongoUri(uri) {
  const httpUrl = uri.replace(/^mongodb(\+srv)?:\/\//, "http://");
  const parsed = new URL(httpUrl);
  const host = parsed.hostname;
  const dbName = parsed.pathname.replace(/^\//, "").split("?")[0];
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`Refusing non-local MongoDB host for Lighthouse: ${host}`);
  }
  if (dbName !== "pairprep_e2e") {
    throw new Error(`Refusing non-E2E MongoDB database for Lighthouse: ${dbName}`);
  }
}

function signSessionId(sessionId, secret) {
  const hash = createHmac("sha256", secret)
    .update(sessionId)
    .digest("base64")
    .replace(/=+$/, "");
  return `s:${sessionId}.${hash}`;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Unable to allocate port")));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealthz(apiBaseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await globalThis.fetch(`${apiBaseUrl}/healthz`);
      if (res.ok) {
        const body = await res.json();
        if (body?.status === "ok" && body?.db === "ok") {
          return;
        }
      }
    } catch {
      // Retry until ready
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for API server at ${apiBaseUrl}/healthz`);
}

function createDistProxyServer(apiPort) {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    // Reverse proxy API & healthcheck routes to backend
    if (pathname.startsWith("/api/") || pathname === "/healthz") {
      const proxyReq = http.request(
        {
          hostname: "127.0.0.1",
          port: apiPort,
          path: req.url,
          method: req.method,
          headers: {
            ...req.headers,
            host: `127.0.0.1:${apiPort}`,
          },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on("error", (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "text/plain" });
        }
        res.end(`Proxy error: ${err.message}`);
      });
      req.pipe(proxyReq);
      return;
    }

    // Serve built static assets from apps/web/dist with SPA fallback
    const safeRel = path.posix
      .normalize(decodeURIComponent(pathname))
      .replace(/^\/+/, "");
    let targetPath = path.join(webDistDir, safeRel);
    if (!targetPath.startsWith(webDistDir)) {
      res.writeHead(403).end("Forbidden");
      return;
    }

    const existsAsFile = fs.existsSync(targetPath) && fs.statSync(targetPath).isFile();

    if (!existsAsFile) {
      if (path.extname(safeRel)) {
        res.writeHead(404).end("Not Found");
        return;
      }
      targetPath = path.join(webDistDir, "index.html");
    }

    const ext = path.extname(targetPath).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    const isImmutableAsset = pathname.startsWith("/assets/");
    const rawBuf = fs.readFileSync(targetPath);

    const headers = {
      "Content-Type": mime,
      "Cache-Control": isImmutableAsset
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    };

    const acceptEncoding = String(req.headers["accept-encoding"] || "");
    if (COMPRESSIBLE_EXTS.has(ext) && acceptEncoding.includes("gzip")) {
      const gz = gzipSync(rawBuf, { level: 6 });
      headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      headers["Content-Length"] = String(gz.length);
      res.writeHead(200, headers);
      res.end(gz);
      return;
    }

    headers["Content-Length"] = String(rawBuf.length);
    res.writeHead(200, headers);
    res.end(rawBuf);
  });

  // Tunnel WebSocket upgrades (/sync, /socket.io) cleanly to backend
  server.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (
      !reqUrl.pathname.startsWith("/sync") &&
      !reqUrl.pathname.startsWith("/socket.io")
    ) {
      socket.destroy();
      return;
    }

    const upstream = net.connect(apiPort, "127.0.0.1", () => {
      const headerLines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i];
        const val = req.rawHeaders[i + 1];
        if (name.toLowerCase() === "host") {
          headerLines.push(`${name}: 127.0.0.1:${apiPort}`);
        } else {
          headerLines.push(`${name}: ${val}`);
        }
      }
      upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head && head.length > 0) {
        upstream.write(head);
      }
      upstream.pipe(socket);
      socket.pipe(upstream);
    });

    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  return server;
}

function quoteWinCmdArg(arg) {
  if (/[\s"&|<>^()]/.test(arg)) {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return arg;
}

function runLighthouseCli({ url, reportPath, chromePath, extraHeadersPath }) {
  return new Promise((resolve, reject) => {
    const args = [
      "--yes",
      "lighthouse@13.7.0",
      url,
      "--output=json",
      `--output-path=${reportPath}`,
      "--only-categories=performance,accessibility,best-practices",
      "--chrome-flags=--headless=new --no-sandbox --disable-gpu",
      "--quiet",
    ];
    if (extraHeadersPath) {
      args.push(`--extra-headers=${extraHeadersPath}`, "--disable-storage-reset");
    }

    const env = {
      ...process.env,
      CHROME_PATH: chromePath,
    };

    const child =
      process.platform === "win32"
        ? spawn(
            "cmd.exe",
            ["/d", "/s", "/c", ["npx", ...args].map(quoteWinCmdArg).join(" ")],
            {
              cwd: rootDir,
              env,
              stdio: ["ignore", "pipe", "pipe"],
              windowsVerbatimArguments: true,
            }
          )
        : spawn("npx", args, {
            cwd: rootDir,
            env,
            stdio: ["ignore", "pipe", "pipe"],
          });

    let stderr = "";
    let stdout = "";
    child.stdout?.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr?.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `Lighthouse exited with code ${code} for ${url}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`
          )
        );
        return;
      }
      resolve();
    });
  });
}

async function main() {
  if (!fs.existsSync(path.join(webDistDir, "index.html"))) {
    throw new Error(`Missing web dist at ${webDistDir}. Run "npm run build" first.`);
  }
  if (!fs.existsSync(serverEntryPath)) {
    throw new Error(
      `Missing server dist at ${serverEntryPath}. Run "npm run build" first.`
    );
  }
  validateE2EMongoUri(E2E_MONGO_URI);

  const chromePath = chromium.executablePath();
  if (!chromePath || !fs.existsSync(chromePath)) {
    throw new Error(`Playwright Chromium binary not found at ${chromePath}`);
  }

  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const apiBaseUrl = `http://127.0.0.1:${apiPort}`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pairprep-lh-"));
  let conn = null;
  let userId = null;
  let sessionId = null;
  let createdRoomId = null;
  let apiProc = null;
  let webServer = null;

  try {
    // 1. Seed user + session directly in pairprep_e2e
    conn = await mongoose
      .createConnection(E2E_MONGO_URI, { serverSelectionTimeoutMS: 3000 })
      .asPromise();
    userId = new mongoose.Types.ObjectId();
    sessionId = `lh_sess_${Date.now()}`;

    await conn.collection("users").insertOne({
      _id: userId,
      provider: "github",
      providerId: `gh_lh_${Date.now()}`,
      displayName: "Lighthouse Auditor",
      email: `lighthouse.${Date.now()}@pairprep.com`,
      role: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await conn.collection("sessions").insertOne({
      _id: sessionId,
      session: JSON.stringify({
        cookie: {
          originalMaxAge: 604800000,
          expires: new Date(Date.now() + 604800000).toISOString(),
          secure: false,
          httpOnly: true,
          path: "/",
          sameSite: "lax",
        },
        passport: { user: userId.toString() },
      }),
      expires: new Date(Date.now() + 604800000),
    });

    const signedCookie = signSessionId(sessionId, E2E_SESSION_SECRET);
    const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(signedCookie)}`;

    // 2. Start built backend server + built web static/proxy server
    apiProc = spawn(process.execPath, [serverEntryPath], {
      cwd: rootDir,
      env: {
        ...process.env,
        NODE_ENV: "development",
        PAIRPREP_E2E: "1",
        PORT: String(apiPort),
        SITE_ORIGIN: webOrigin,
        CLIENT_ORIGIN: webOrigin,
        MONGODB_URI: E2E_MONGO_URI,
        SESSION_SECRET: E2E_SESSION_SECRET,
        RATE_LIMIT_MAX: "1000",
        RUNNER_ENABLED: "false",
        LOG_LEVEL: "error",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let apiStderr = "";
    apiProc.stderr?.on("data", (d) => {
      apiStderr += d.toString();
    });

    await waitForHealthz(apiBaseUrl).catch((err) => {
      throw new Error(`${err.message}\nAPI stderr:\n${apiStderr}`);
    });

    webServer = createDistProxyServer(apiPort);
    await new Promise((resolve) => webServer.listen(webPort, "127.0.0.1", resolve));

    // 3. Create throwaway room through live API proxy
    const createRoomRes = await globalThis.fetch(`${webOrigin}/api/v1/rooms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-Requested-With": "pairprep",
      },
      body: JSON.stringify({ title: "Lighthouse Perf Room", language: "python" }),
    });
    if (!createRoomRes.ok) {
      throw new Error(
        `Failed to create throwaway Lighthouse room: HTTP ${createRoomRes.status} ${await createRoomRes.text()}`
      );
    }
    const createdRoomJson = await createRoomRes.json();
    const roomSlug = createdRoomJson.room.slug;
    createdRoomId = createdRoomJson.room.id;

    const headersFile = path.join(tmpDir, "auth-headers.json");
    fs.writeFileSync(headersFile, JSON.stringify({ Cookie: cookieHeader }), "utf8");

    const targets = [
      { name: "Landing (/)", url: `${webOrigin}/`, expectedPath: "/", auth: false },
      {
        name: "Dashboard (/dashboard)",
        url: `${webOrigin}/dashboard`,
        expectedPath: "/dashboard",
        auth: true,
      },
      {
        name: `Room (/r/${roomSlug})`,
        url: `${webOrigin}/r/${roomSlug}`,
        expectedPath: `/r/${roomSlug}`,
        auth: true,
      },
    ];

    const results = [];
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const reportPath = path.join(tmpDir, `lh-${i}.json`);
      await runLighthouseCli({
        url: target.url,
        reportPath,
        chromePath,
        extraHeadersPath: target.auth ? headersFile : null,
      });

      const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
      const finalUrl = new URL(report.finalDisplayedUrl || report.finalUrl || target.url);
      if (finalUrl.pathname !== target.expectedPath) {
        throw new Error(
          `Lighthouse for ${target.name} redirected unexpectedly to "${finalUrl.pathname}" instead of "${target.expectedPath}"`
        );
      }

      const perf = Math.round((report.categories.performance?.score ?? 0) * 100);
      const a11y = Math.round((report.categories.accessibility?.score ?? 0) * 100);
      const bp = Math.round((report.categories["best-practices"]?.score ?? 0) * 100);
      const cls = report.audits["cumulative-layout-shift"]?.numericValue ?? 0;
      const lcpMs = Math.round(
        report.audits["largest-contentful-paint"]?.numericValue ?? 0
      );
      const ttiMs = Math.round(report.audits["interactive"]?.numericValue ?? 0);
      const fcpMs = Math.round(
        report.audits["first-contentful-paint"]?.numericValue ?? 0
      );

      results.push({
        route: target.name,
        performance: perf,
        accessibility: a11y,
        bestPractices: bp,
        cls: Number(cls.toFixed(4)),
        fcpMs,
        lcpMs,
        ttiMs,
      });

      if (a11y < 90) {
        throw new Error(
          `Accessibility score ${a11y} below >= 90 threshold on ${target.name}`
        );
      }
    }

    console.log("=== PairPrep Built-Dist Lighthouse Report ===");
    for (const r of results) {
      console.log(
        `${r.route.padEnd(28)} | Perf=${String(r.performance).padStart(3)} | A11y=${String(r.accessibility).padStart(3)} | BP=${String(r.bestPractices).padStart(3)} | CLS=${r.cls} | FCP=${r.fcpMs}ms | LCP=${r.lcpMs}ms | TTI=${r.ttiMs}ms`
      );
    }
  } finally {
    if (webServer) {
      await new Promise((resolve) => webServer.close(() => resolve())).catch(() => {});
    }
    if (apiProc && !apiProc.killed) {
      apiProc.kill("SIGTERM");
      await delay(300);
    }
    if (conn) {
      try {
        if (createdRoomId) {
          const roomObjId = new mongoose.Types.ObjectId(createdRoomId);
          await conn.collection("room_members").deleteMany({ roomId: roomObjId });
          await conn.collection("doc_updates").deleteMany({ roomId: roomObjId });
          await conn.collection("doc_snapshots").deleteMany({ roomId: roomObjId });
          await conn.collection("rooms").deleteOne({ _id: roomObjId });
        }
        if (sessionId) await conn.collection("sessions").deleteOne({ _id: sessionId });
        if (userId) await conn.collection("users").deleteOne({ _id: userId });
        await conn.close();
      } catch {
        // Ignore cleanup failures
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
