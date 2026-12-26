import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parse } from "dotenv";

const { values } = parseArgs({ options: {
  repo: { type: "string", default: "https://github.com/SRISANJAYG/Krikbuzz" },
  url: { type: "string" },
  "check-public": { type: "boolean", default: false },
} });
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const required = ["README.md", "ARCHITECTURE.md", "SUBMISSION.md", ".env.example", "package-lock.json"];
const missing = required.filter((name) => !existsSync(name));
const readme = existsSync("README.md") ? readFileSync("README.md", "utf8") : "";
const missingReadmeSections = ["Run locally", "Test logins", "Feature status", "Architecture", "API contract", "AI usage log"]
  .filter((name) => !readme.includes(`## ${name}\n`) && !readme.includes(`## ${name}\r\n`));
const env = existsSync(".env") ? parse(readFileSync(".env")) : {};
const secrets = ["GROQ_API_KEY", "AI_API_KEY", "JWT_SECRET", "ADMIN_PASSWORD"].map((name) => env[name]).filter((value) => value && value.length >= 8).map((value) => Buffer.from(value));
const findings: { location: string; reason: string }[] = [];
function scan(location: string, content: Buffer) {
  if (secrets.some((secret) => content.includes(secret))) findings.push({ location, reason: "Configured credential found; content omitted" });
  if (/(?:gsk_[A-Za-z0-9]{25,}|sk-(?:proj-)?[A-Za-z0-9_-]{30,})/.test(content.toString("utf8")))
    findings.push({ location, reason: "Provider key pattern found; content omitted" });
  if (/(^|\/)\.env(?:\.|$)/.test(location) && !location.endsWith(".env.example"))
    findings.push({ location, reason: "Environment file would be public" });
}
const tracked = git("ls-files", "-z").split("\0").filter(Boolean);
const files = [...new Set([...tracked, ...git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean)])]
  .filter((file) => existsSync(file));
for (const file of files) scan(file, readFileSync(file));
const objects = git("rev-list", "--objects", "--all").trim().split("\n").map((entry) => {
  const separator = entry.indexOf(" ");
  return { sha: separator < 0 ? entry : entry.slice(0, separator), path: separator < 0 ? "" : entry.slice(separator + 1) };
}).filter((entry) => entry.path);
const objectPaths = new Map(objects.map((entry) => [entry.sha, entry.path]));
const batch = execFileSync("git", ["cat-file", "--batch"], {
  input: [...objectPaths.keys()].join("\n") + "\n", maxBuffer: 64 * 1024 * 1024,
});
let offset = 0, historicalBlobs = 0;
while (offset < batch.length) {
  const end = batch.indexOf(10, offset);
  if (end < 0) throw new Error("Invalid Git batch response");
  const [sha, type, rawSize] = batch.subarray(offset, end).toString("utf8").split(" ");
  const size = Number(rawSize);
  if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid Git object size");
  const body = batch.subarray(end + 1, end + 1 + size);
  if (type === "blob") { historicalBlobs++; scan(`history/${objectPaths.get(sha)}`, body); }
  offset = end + 1 + size + 1;
}
const localPassed = !missing.length && !missingReadmeSections.length && !findings.length;
const publicChecks: Record<string, unknown> = {};
if (values["check-public"]) {
  const repo = new URL(values.repo!);
  if (repo.protocol !== "https:" || repo.hostname !== "github.com" || repo.username || repo.password)
    throw new Error("Use a public HTTPS GitHub repository URL without credentials");
  const parts = repo.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
  if (parts.length !== 2) throw new Error("Use the repository root URL");
  const response = await fetch(`https://api.github.com/repos/${parts.join("/")}`, { headers: { "User-Agent": "Krikbuzz-submission-audit" }, signal: AbortSignal.timeout(15000) });
  if (response.ok) {
    const repoData = await response.json() as { private: boolean; created_at: string; html_url: string; default_branch: string };
    publicChecks.repository = { url: repoData.html_url, public: !repoData.private, createdAt: repoData.created_at, createdAfterUnlock: new Date(repoData.created_at).getTime() > new Date("2026-12-21T00:00:00+05:30").getTime(), defaultBranch: repoData.default_branch };
  } else publicChecks.repository = { verified: false, status: response.status };
  if (values.url) {
    const url = new URL(values.url);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
      throw new Error("Use the public HTTPS app origin without credentials or query parameters");
    const [page, health, matches, capabilities] = await Promise.all(["/", "/api/health", "/api/matches", "/api/capabilities"].map((path) => fetch(new URL(path, url), { signal: AbortSignal.timeout(20000) })));
    const healthBody = await health.json();
    const matchBody = await matches.json() as { id: string }[];
    const capabilityBody = await capabilities.json();
    publicChecks.live = { url: url.origin, guestPage: page.ok && (page.headers.get("content-type") || "").includes("text/html"), health: health.ok && JSON.stringify(healthBody) === JSON.stringify({ status: "ok" }), demo: matches.ok && Array.isArray(matchBody) && matchBody.some((match) => match.id === "demo"), capabilities: capabilityBody, note: "Configured AI capability is not proof of a successful hosted model call. Browser, moderation, persistence and 50-client checks are separate." };
  }
}
const report = {
  timestamp: new Date().toISOString(),
  localPassed,
  local: { missing, missingReadmeSections, workingFilesScanned: files.length, historicalBlobsScanned: historicalBlobs, secretFindings: findings, firstLocalCommit: git("log", "--reverse", "--format=%aI").trim().split("\n")[0] },
  publicChecks,
  notCoveredByThisAudit: ["Operational tests (50-client latency, browser checks, persistence and real moderation) are recorded separately in reports/verification.md.", "This point-in-time audit cannot establish future availability or provider capacity through 31 January 2027.", "Credential revocation/rotation and the owner's personal authorship/understanding declaration require separate verification."],
  scanScope: "Configured local credentials and common Groq/OpenAI key patterns in working files and reachable Git history. Values/lines are never emitted. This targeted scan cannot detect every secret format.",
};
mkdirSync("reports", { recursive: true });
writeFileSync("reports/submission-audit.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (!localPassed) process.exitCode = 1;
