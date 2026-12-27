#!/usr/bin/env node
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "apps", "web", "dist");
const manifestPath = path.join(distDir, ".vite", "manifest.json");
const indexHtmlPath = path.join(distDir, "index.html");
const serverDistDir = path.join(rootDir, "apps", "server", "dist");

const KIB = 1024;

// Non-editor raw size budgets in KiB (1 KiB = 1024 B) anchored to main + T16
const BUDGETS_KIB = {
  entryJs: 380,
  landingDeltaJs: 260,
  landingCombinedJs: 640,
  roomNonEditorDeltaJs: 480,
  appCss: 120,
};

function toKiB(bytes) {
  return bytes / KIB;
}

function fmtSize(bytes, gzipBytes) {
  const rawStr = `${toKiB(bytes).toFixed(2)} KiB`.padStart(12);
  const gzStr = `${toKiB(gzipBytes).toFixed(2)} KiB`.padStart(12);
  return `${rawStr}  (gzip ${gzStr})`;
}

function readAssetSizes(relFile) {
  const fullPath = path.join(distDir, relFile);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing manifest asset: ${fullPath}`);
  }
  const buf = fs.readFileSync(fullPath);
  const gz = gzipSync(buf, { level: 9 }).length;
  return { raw: buf.length, gzip: gz };
}

function findManifestKey(manifest, predicate) {
  for (const [key, entry] of Object.entries(manifest)) {
    if (predicate(key, entry)) return key;
  }
  return null;
}

function collectStaticClosure(manifest, rootKey, options = {}) {
  const excludeKeys = options.excludeKeys ?? new Set();
  const visitedKeys = new Set();
  const jsFiles = new Set();
  const cssFiles = new Set();

  function visit(key) {
    if (!key || visitedKeys.has(key) || excludeKeys.has(key)) return;
    visitedKeys.add(key);
    const node = manifest[key];
    if (!node) return;
    if (node.file && node.file.endsWith(".js")) jsFiles.add(node.file);
    for (const css of node.css ?? []) cssFiles.add(css);
    for (const imp of node.imports ?? []) visit(imp);
  }

  visit(rootKey);
  return { visitedKeys, jsFiles, cssFiles };
}

function sumFiles(files) {
  let raw = 0;
  let gzip = 0;
  for (const f of files) {
    const s = readAssetSizes(f);
    raw += s.raw;
    gzip += s.gzip;
  }
  return { raw, gzip };
}

function checkForbiddenInClosure(label, closure, forbiddenPatterns) {
  const hits = [];
  for (const f of [...closure.jsFiles, ...closure.cssFiles]) {
    if (forbiddenPatterns.some((re) => re.test(f))) {
      hits.push(f);
    }
  }
  if (hits.length > 0) {
    throw new Error(
      `Lazy isolation violation in "${label}": statically imports ${hits.join(", ")}`
    );
  }
}

function checkServerDistClean() {
  if (!fs.existsSync(serverDistDir)) return;
  const stack = [serverDistDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith(".js")) {
        const txt = fs.readFileSync(full, "utf8");
        if (txt.includes("monaco-vim") || txt.includes("axe-core")) {
          throw new Error(`Dev/client dependency leaked into apps/server/dist: ${full}`);
        }
      }
    }
  }
}

function main() {
  if (!fs.existsSync(manifestPath) || !fs.existsSync(indexHtmlPath)) {
    throw new Error(
      `Build artifacts missing (${manifestPath} / ${indexHtmlPath}). Run "npm run build" first.`
    );
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");

  // 1. Check index.html has no eager monaco-editor, monaco-vim, or editor.worker tags
  const headTags = [...indexHtml.matchAll(/<(script|link)[^>]+>/gi)].map((m) => m[0]);
  for (const tag of headTags) {
    if (/(monaco-editor|monaco-vim|editor\.worker)/i.test(tag)) {
      throw new Error(`index.html eagerly loads or preloads editor asset: ${tag}`);
    }
  }

  // 2. Entry closure (index.html)
  const entryClosure = collectStaticClosure(manifest, "index.html");
  checkForbiddenInClosure("index.html (entry)", entryClosure, [
    /monaco-editor/i,
    /monaco-vim/i,
    /editor\.worker/i,
  ]);

  // 3. Route delta closures (excluding index.html base + non-editor lazy isolation)
  const landingKey =
    findManifestKey(manifest, (k) => k === "src/marketing/landing.tsx") ??
    findManifestKey(
      manifest,
      (k, v) => /^_landing-.*\.js$/.test(k) || v?.name === "landing"
    );
  const loginKey = findManifestKey(manifest, (k) => k === "src/marketing/login.tsx");
  const dashboardKey = findManifestKey(
    manifest,
    (k) => k === "src/pages/DashboardPage.tsx"
  );
  const roomPageKey = findManifestKey(
    manifest,
    (k, v) => v?.name === "RoomPage" || k === "src/pages/RoomPage.tsx"
  );
  const collabEditorKey = findManifestKey(
    manifest,
    (k) => k === "src/components/CollaborativeEditor.tsx"
  );
  const settingsDrawerKey = findManifestKey(
    manifest,
    (k) => k === "src/components/workspace/SettingsDrawer.tsx"
  );
  const commandPaletteKey = findManifestKey(
    manifest,
    (k) => k === "src/components/workspace/CommandPalette.tsx"
  );
  const monacoEditorChunkKey = findManifestKey(
    manifest,
    (_k, v) => v?.name === "monaco-editor"
  );
  const monacoVimChunkKey = findManifestKey(
    manifest,
    (_k, v) => v?.name === "monaco-vim"
  );

  if (!landingKey || !loginKey || !dashboardKey || !roomPageKey) {
    throw new Error("Unable to locate expected route chunks in manifest.json");
  }

  const landingClosure = collectStaticClosure(manifest, landingKey, {
    excludeKeys: entryClosure.visitedKeys,
  });
  const loginClosure = collectStaticClosure(manifest, loginKey, {
    excludeKeys: entryClosure.visitedKeys,
  });
  const dashboardClosure = collectStaticClosure(manifest, dashboardKey, {
    excludeKeys: entryClosure.visitedKeys,
  });
  const roomPageClosure = collectStaticClosure(manifest, roomPageKey, {
    excludeKeys: entryClosure.visitedKeys,
  });

  for (const [label, closure] of [
    ["landing", landingClosure],
    ["login", loginClosure],
    ["DashboardPage", dashboardClosure],
    ["RoomPage shell", roomPageClosure],
  ]) {
    checkForbiddenInClosure(label, closure, [
      /monaco-editor/i,
      /monaco-vim/i,
      /editor\.worker/i,
    ]);
  }

  // Also ensure CollaborativeEditor's static imports exclude monaco-vim (must remain in dynamicImports!)
  if (collabEditorKey) {
    const collabStatic = collectStaticClosure(manifest, collabEditorKey, {
      excludeKeys: new Set([
        ...entryClosure.visitedKeys,
        ...(monacoEditorChunkKey ? [monacoEditorChunkKey] : []),
      ]),
    });
    checkForbiddenInClosure("CollaborativeEditor static", collabStatic, [/monaco-vim/i]);
  }

  // Collect Non-Editor Room Workspace JS closure (RoomPage shell + SettingsDrawer + CommandPalette + non-Monaco CollaborativeEditor code)
  const roomNonEditorExclude = new Set([
    ...entryClosure.visitedKeys,
    ...(monacoEditorChunkKey ? [monacoEditorChunkKey] : []),
    ...(monacoVimChunkKey ? [monacoVimChunkKey] : []),
  ]);
  const roomNonEditorFiles = new Set(roomPageClosure.jsFiles);
  for (const extraKey of [collabEditorKey, settingsDrawerKey, commandPaletteKey]) {
    if (!extraKey) continue;
    const c = collectStaticClosure(manifest, extraKey, {
      excludeKeys: roomNonEditorExclude,
    });
    for (const f of c.jsFiles) roomNonEditorFiles.add(f);
  }

  // Collect all App CSS excluding monaco-editor*.css & lazy @fontsource css
  const assetsDir = path.join(distDir, "assets");
  const allAssets = fs.readdirSync(assetsDir);
  const appCssFiles = allAssets
    .filter(
      (name) =>
        name.endsWith(".css") && !/^monaco-editor-/.test(name) && !/^latin-/.test(name)
    )
    .map((name) => `assets/${name}`);

  const monacoAssets = allAssets
    .filter(
      (name) =>
        /^monaco-editor-/.test(name) ||
        /^editor\.worker-/.test(name) ||
        /^codicon-/.test(name)
    )
    .map((name) => `assets/${name}`);
  const vimAssets = allAssets
    .filter((name) => /^monaco-vim-/.test(name))
    .map((name) => `assets/${name}`);
  const fontAssets = allAssets
    .filter((name) => /\.(woff|woff2|ttf)$/.test(name) && !/^codicon-/.test(name))
    .map((name) => `assets/${name}`);

  const entrySize = sumFiles(entryClosure.jsFiles);
  const landingDeltaSize = sumFiles(landingClosure.jsFiles);
  const landingCombinedSize = {
    raw: entrySize.raw + landingDeltaSize.raw,
    gzip: entrySize.gzip + landingDeltaSize.gzip,
  };
  const roomNonEditorSize = sumFiles(roomNonEditorFiles);
  const appCssSize = sumFiles(appCssFiles);
  const monacoSize = sumFiles(monacoAssets);
  const vimSize = sumFiles(vimAssets);
  const fontSize = sumFiles(fontAssets);

  checkServerDistClean();

  console.log("=== PairPrep Bundle Budget Report (1 KiB = 1024 B) ===");
  console.log(
    `App Entry JS (index + react-vendor) : ${fmtSize(entrySize.raw, entrySize.gzip)}  [cap <= ${BUDGETS_KIB.entryJs} KiB]`
  );
  console.log(
    `Landing Delta JS                    : ${fmtSize(landingDeltaSize.raw, landingDeltaSize.gzip)}  [cap <= ${BUDGETS_KIB.landingDeltaJs} KiB]`
  );
  console.log(
    `Landing Total Initial JS            : ${fmtSize(landingCombinedSize.raw, landingCombinedSize.gzip)}  [cap <= ${BUDGETS_KIB.landingCombinedJs} KiB]`
  );
  console.log(
    `Room Non-Editor JS (incl. yjs/UI)   : ${fmtSize(roomNonEditorSize.raw, roomNonEditorSize.gzip)}  [cap <= ${BUDGETS_KIB.roomNonEditorDeltaJs} KiB]`
  );
  console.log(
    `App CSS (excl. Monaco/fonts)        : ${fmtSize(appCssSize.raw, appCssSize.gzip)}  [cap <= ${BUDGETS_KIB.appCss} KiB]`
  );
  console.log("--- Lazy-Only Chunks & Self-Hosted Fonts (Excluded from App Budget) ---");
  console.log(
    `Monaco + Worker + Codicon (room)    : ${fmtSize(monacoSize.raw, monacoSize.gzip)}`
  );
  console.log(
    `monaco-vim (on-demand Vim only)     : ${fmtSize(vimSize.raw, vimSize.gzip)}`
  );
  console.log(
    `Self-hosted Font Files (all)        : ${fmtSize(fontSize.raw, fontSize.gzip)}`
  );
  console.log(
    "Lazy Isolation Check                : PASS (0 Monaco/Vim imports in index, landing, login, dashboard, or RoomPage shell)"
  );

  const failures = [];
  if (toKiB(entrySize.raw) > BUDGETS_KIB.entryJs) {
    failures.push(
      `Entry JS ${toKiB(entrySize.raw).toFixed(2)} KiB exceeds ${BUDGETS_KIB.entryJs} KiB`
    );
  }
  if (toKiB(landingDeltaSize.raw) > BUDGETS_KIB.landingDeltaJs) {
    failures.push(
      `Landing delta JS ${toKiB(landingDeltaSize.raw).toFixed(2)} KiB exceeds ${BUDGETS_KIB.landingDeltaJs} KiB`
    );
  }
  if (toKiB(landingCombinedSize.raw) > BUDGETS_KIB.landingCombinedJs) {
    failures.push(
      `Landing combined JS ${toKiB(landingCombinedSize.raw).toFixed(2)} KiB exceeds ${BUDGETS_KIB.landingCombinedJs} KiB`
    );
  }
  if (toKiB(roomNonEditorSize.raw) > BUDGETS_KIB.roomNonEditorDeltaJs) {
    failures.push(
      `Room non-editor JS ${toKiB(roomNonEditorSize.raw).toFixed(2)} KiB exceeds ${BUDGETS_KIB.roomNonEditorDeltaJs} KiB`
    );
  }
  if (toKiB(appCssSize.raw) > BUDGETS_KIB.appCss) {
    failures.push(
      `App CSS ${toKiB(appCssSize.raw).toFixed(2)} KiB exceeds ${BUDGETS_KIB.appCss} KiB`
    );
  }
  if (vimAssets.length === 0) {
    failures.push("Expected isolated monaco-vim lazy chunk in dist/assets");
  }

  if (failures.length > 0) {
    throw new Error(`Bundle budget check failed:\n- ${failures.join("\n- ")}`);
  }
}

main();
