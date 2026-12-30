import fs from "node:fs";

let cachedVersion: string | null = null;

/**
 * Resolves the server package semver version from apps/server/package.json once.
 * Works identically under tsx/Vitest (src/version.ts) and compiled ESM (dist/version.js).
 */
export function resolveAppVersion(): string {
  if (cachedVersion !== null) return cachedVersion;

  const pkgUrl = new URL("../package.json", import.meta.url);
  const raw = fs.readFileSync(pkgUrl, "utf8");
  const parsed = JSON.parse(raw) as { version?: unknown };
  if (typeof parsed.version !== "string" || !parsed.version.trim()) {
    throw new Error("apps/server/package.json is missing a valid version string");
  }
  cachedVersion = parsed.version.trim();
  return cachedVersion;
}
