import { Buffer } from "node:buffer";
import console from "node:console";
import http from "node:http";
import process from "node:process";
import { PINNED_SANDBOX_IMAGES } from "../../apps/runner/dist/images.js";

const socketPath =
  process.env.DOCKER_SOCKET_PATH ||
  (process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock");

function dockerRequest(method, path) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path,
        method,
        headers: { Host: "localhost" },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.setTimeout(300_000, () => {
      req.destroy(new Error(`Timed out: ${method} ${path}`));
    });
    req.on("error", reject);
    req.end();
  });
}

async function main() {
  console.log(`[prepull] using Docker socket: ${socketPath}`);
  const images = Object.entries(PINNED_SANDBOX_IMAGES);
  for (const [key, imageRef] of images) {
    const inspectRes = await dockerRequest(
      "GET",
      `/images/${encodeURIComponent(imageRef)}/json`
    );
    if (inspectRes.statusCode === 200) {
      const info = JSON.parse(inspectRes.body);
      const mib = (info.Size / (1024 * 1024)).toFixed(2);
      console.log(`[prepull] ${key}: already present (${imageRef}, ${mib} MiB)`);
      continue;
    }

    console.log(`[prepull] ${key}: pulling ${imageRef}...`);
    const pullRes = await dockerRequest(
      "POST",
      `/images/create?fromImage=${encodeURIComponent(imageRef)}`
    );
    if (pullRes.statusCode !== 200) {
      throw new Error(
        `Failed to pull ${imageRef} (${pullRes.statusCode}): ${pullRes.body}`
      );
    }
    console.log(`[prepull] ${key}: pulled successfully`);
  }
}

void main().catch((err) => {
  console.error("[prepull] error:", err);
  process.exit(1);
});
