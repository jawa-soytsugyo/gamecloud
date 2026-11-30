#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STAGE_DIR = path.join(ROOT, ".cf-dist");
const PROJECT_NAME = process.env.CF_PAGES_PROJECT || "gamecloud";
const PRODUCTION_BRANCH = process.env.CF_PAGES_BRANCH || "main";
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB Cloudflare Pages per-file limit

const ROOT_FILES = [
  "_headers",
  "_redirects",
  "index.html",
  "style.css",
  "app.js",
  "manifest.json",
];

const ASSET_FILES = [
  "assets/icon-192.png",
  "assets/icon-512.png",
];

const COPY_DIRS = [
  "assets/chunks",
  "games",
  "vendor",
];

const SKIP_EXTS = new Set([".zip", ".so", ".log"]);

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");
const KEEP_STAGE = args.has("--keep");
const LOGIN_ONLY = args.has("--login");

function getWranglerBin() {
  const localWin = path.join(ROOT, "node_modules", ".bin", "wrangler.cmd");
  const localUnix = path.join(ROOT, "node_modules", ".bin", "wrangler");
  if (process.platform === "win32" && fs.existsSync(localWin)) return localWin;
  if (fs.existsSync(localUnix)) return localUnix;
  return process.platform === "win32" ? "npx.cmd" : "npx";
}

function runWrangler(wranglerArgs, { capture = false } = {}) {
  const bin = getWranglerBin();
  const isNpx = bin.endsWith("npx") || bin.endsWith("npx.cmd");
  const fullArgs = isNpx ? ["wrangler", ...wranglerArgs] : wranglerArgs;
  return spawnSync(bin, fullArgs, {
    cwd: ROOT,
    stdio: capture ? "pipe" : "inherit",
    encoding: "utf8",
    shell: process.platform === "win32",
  });
}

function copyFileChecked(relPath, stats) {
  const src = path.join(ROOT, relPath);
  if (!fs.existsSync(src)) return;
  const ext = path.extname(src).toLowerCase();
  if (SKIP_EXTS.has(ext)) return;
  const st = fs.statSync(src);
  if (st.size >= MAX_FILE_BYTES) {
    throw new Error(`Fayl 25 MiB limitdan katta: ${relPath} (${(st.size / 1048576).toFixed(2)} MiB)`);
  }
  const dest = path.join(STAGE_DIR, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  stats.files += 1;
  stats.bytes += st.size;
  if (st.size > stats.maxBytes) {
    stats.maxBytes = st.size;
    stats.maxFile = relPath;
  }
}

function copyDirChecked(relDir, stats) {
  const srcDir = path.join(ROOT, relDir);
  if (!fs.existsSync(srcDir)) return;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const childRel = path.join(relDir, entry.name);
    if (entry.isDirectory()) {
      copyDirChecked(childRel, stats);
    } else if (entry.isFile()) {
      copyFileChecked(childRel, stats);
    }
  }
}

function stageFiles() {
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_DIR, { recursive: true });
  const stats = { files: 0, bytes: 0, maxBytes: 0, maxFile: "" };

  for (const f of ROOT_FILES) copyFileChecked(f, stats);
  for (const f of ASSET_FILES) copyFileChecked(f, stats);
  for (const d of COPY_DIRS) copyDirChecked(d, stats);

  console.log(
    `[GameCloud CF] ${stats.files} ta fayl tayyorlandi (${(stats.bytes / 1048576).toFixed(1)} MiB). ` +
    `Eng katta fayl: ${stats.maxFile} (${(stats.maxBytes / 1048576).toFixed(2)} MiB < 25 MiB).`
  );
  return stats;
}

function ensureLoggedIn() {
  const who = runWrangler(["whoami"], { capture: true });
  const out = `${who.stdout || ""}\n${who.stderr || ""}`;
  if (who.status === 0 && !/not authenticated/i.test(out)) {
    console.log("[GameCloud CF] Cloudflare akkaunt ulangan.");
    return true;
  }
  console.log("[GameCloud CF] Cloudflare login kerak — brauzerda tasdiqlash oynasi ochiladi...");
  const login = runWrangler(["login"]);
  return login.status === 0;
}

function main() {
  if (LOGIN_ONLY) {
    const res = runWrangler(["login"]);
    process.exit(res.status ?? 1);
  }

  stageFiles();

  if (DRY_RUN) {
    console.log("[GameCloud CF] Dry-run muvaffaqiyatli tugadi (deploy qilinmadi).");
    if (!KEEP_STAGE) fs.rmSync(STAGE_DIR, { recursive: true, force: true });
    process.exit(0);
  }

  if (!ensureLoggedIn()) {
    console.error("[GameCloud CF] Login tugallanmadi.");
    if (!KEEP_STAGE) fs.rmSync(STAGE_DIR, { recursive: true, force: true });
    process.exit(1);
  }

  // Ensure Pages project exists (ignore error if it already exists)
  runWrangler(
    ["pages", "project", "create", PROJECT_NAME, `--production-branch=${PRODUCTION_BRANCH}`],
    { capture: true }
  );

  console.log(`[GameCloud CF] Cloudflare Pages (${PROJECT_NAME}) ga yuklanmoqda...`);
  const deploy = runWrangler([
    "pages",
    "deploy",
    ".cf-dist",
    `--project-name=${PROJECT_NAME}`,
    `--branch=${PRODUCTION_BRANCH}`,
    "--commit-dirty=true",
  ]);

  if (!KEEP_STAGE) {
    fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  }
  process.exit(deploy.status ?? 1);
}

main();
