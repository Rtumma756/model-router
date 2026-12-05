// Deploy Model Router to Vercel via the connector CLI (project is NOT Git-linked).
// Uploads large files with upload_file, inlines small text files, then
// creates a production deployment.
// First run creates the project (projectSettings framework null); the
// returned projectId is saved to scripts/.vercel-project.json for later runs.
// Usage: node scripts/deploy-vercel.mjs
import { execFile, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TEAM_ID = "team_RioNrdga3Q1JDQxnbYBPW1HM";
const VERCEL_CLI = "/opt/hatch/bin/vercel";
const STATE_FILE = path.join(ROOT, "scripts", ".vercel-project.json");

// Build version: the short commit SHA stamps every local asset URL
// (?v=<sha>) and version.json, so a new deployment can never be served
// with an old cached app.js/jobs.js/orchestrate.js/router.js — the
// exact failure a phone hit on Dec 5 (stale cached copy, Jobs tap
// doing nothing). The app reads the same SHA from
// <meta name="build-sha"> and prompts to refresh when version.json
// reports a newer one. Files on disk keep the __BUILD_SHA__
// placeholder; the stamp happens in memory at deploy time only.
const BUILD_TOKEN = "__BUILD_SHA__";
let buildSha = "";
let buildShort = "";
try {
  buildSha = execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf-8" }).trim();
  buildShort = execSync("git rev-parse --short HEAD", { cwd: ROOT, encoding: "utf-8" }).trim();
} catch {
  buildShort = "dev-" + Date.now().toString(36);
  buildSha = buildShort;
}
console.log(`Build version: ${buildShort} (${buildSha})`);

// Text extensions that may carry the build token. Binary files (none in
// this repo today) are never re-encoded.
const TEXT_EXTS = new Set([".html", ".js", ".css", ".md", ".json", ".txt"]);
function stamp(buf, rel) {
  if (!TEXT_EXTS.has(path.extname(rel))) return buf;
  const text = buf.toString("utf-8");
  if (!text.includes(BUILD_TOKEN)) return buf;
  return Buffer.from(text.split(BUILD_TOKEN).join(buildShort), "utf-8");
}

// Linux caps a single argv string at 128KB, and create_deployment inlines
// every text file into one --arguments-json argument. Files over this
// threshold are uploaded with upload_file first and referenced by sha
// instead (app.js alone is ~68KB — inlining everything trips spawn E2BIG).
// The upload itself is base64, so keep each upload under the same cap:
// no single file in this repo is anywhere near 96KB (base64 of 96KB would
// hit the cap), and the script refuses anything larger.
// NOTE (Dec 5): the cap applies to the SUM of the inlined files, not
// each one — the inlined set grew past 128KB even though every file was
// under 32KB. The inline limit is therefore 8KB, not 32KB: anything
// over 8KB goes up by sha.
const INLINE_LIMIT = 8 * 1024;
const UPLOAD_LIMIT = 90 * 1024;

const EXCLUDE_DIRS = new Set(["node_modules", ".git", "tests"]);
// version.json is generated fresh at deploy time (see below), never
// read from disk — a stale copy on disk must not ship.
const EXCLUDE_FILES = new Set(["scripts/deploy-vercel.mjs", "scripts/.vercel-project.json", "version.json"]);

function listFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue; // e.g. node_modules -> CRM checkout
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full);
    if (entry.isDirectory()) {
      if (!EXCLUDE_DIRS.has(entry.name)) listFiles(full, out);
    } else if (!EXCLUDE_FILES.has(rel)) {
      out.push(rel);
    }
  }
  return out;
}

function callTool(name, args) {
  return new Promise((resolve, reject) => {
    execFile(
      VERCEL_CLI,
      ["call-tool", "--name", name, "--arguments-json", JSON.stringify(args)],
      { maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`${name} failed: ${stderr || err.message}`));
        try {
          const outer = JSON.parse(stdout);
          const text = outer?.content?.[0]?.text;
          resolve(text ? JSON.parse(text) : outer);
        } catch (e) {
          reject(new Error(`${name} unparsable output: ${stdout.slice(0, 500)}`));
        }
      }
    );
  });
}

let projectId = null;
try { projectId = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8")).projectId || null; } catch {}

const files = listFiles(ROOT).sort();
console.log(`Uploading ${files.length} files...`);
const deploymentFiles = [];
for (const rel of files) {
  const buf = stamp(fs.readFileSync(path.join(ROOT, rel)), rel);
  if (buf.length > INLINE_LIMIT) {
    if (buf.length > UPLOAD_LIMIT) throw new Error(`${rel} is ${buf.length} bytes — too large for a single upload_file call; split it first.`);
    const sha = createHash("sha1").update(buf).digest("hex");
    const res = await callTool("upload_file", {
      teamId: TEAM_ID,
      xVercelDigest: sha,
      contentLength: buf.length,
      requestBody: buf.toString("base64"),
    });
    console.log(`  uploaded ${rel} (${buf.length} bytes, sha ${sha.slice(0, 8)}) ->`, JSON.stringify(res).slice(0, 200));
    deploymentFiles.push({ file: rel, sha, size: buf.length });
  } else {
    deploymentFiles.push({ file: rel, data: buf.toString("utf-8"), encoding: "utf-8" });
  }
}

// version.json — the running build's identity, generated per deploy so
// the app can tell a stale cached copy from the live one.
deploymentFiles.push({
  file: "version.json",
  data: JSON.stringify({ sha: buildSha, short: buildShort, builtAt: new Date().toISOString() }, null, 2),
  encoding: "utf-8",
});
console.log(`  + version.json (${buildShort})`);

console.log("Creating production deployment...");
const body = { name: "model-router", target: "production", files: deploymentFiles };
if (projectId) body.project = projectId;
else body.projectSettings = { framework: null };
const dep = await callTool("create_deployment", { teamId: TEAM_ID, requestBody: body });
console.log(JSON.stringify(dep, null, 2));
const d = dep?.result?.deployment || dep;
const pid = d?.project?.id || dep?.projectId;
if (pid && pid !== projectId) {
  fs.writeFileSync(STATE_FILE, JSON.stringify({ projectId: pid }, null, 2));
  console.log("Saved projectId:", pid);
}
if (d?.url) console.log("Live URL: https://" + d.url);
console.log("Deployment id:", d?.id, "state:", d?.readyState || d?.state);
