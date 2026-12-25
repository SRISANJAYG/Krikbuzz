import assert from "node:assert/strict";
import { appendFile } from "node:fs/promises";

const origin = "https://krikbuzz-live-sglv.onrender.com";
const until = Date.parse("2027-02-01T00:00:00+05:30");
if (Date.now() >= until) {
  console.log("January submission monitoring has ended; no requests sent.");
} else {
  const deadline = Date.now() + 120000;
  let first;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(15000) });
      assert.deepEqual(await health.json(), { status: "ok" });
      const response = await fetch(`${origin}/api/matches`, { signal: AbortSignal.timeout(15000) });
      assert(response.ok);
      first = (await response.json()).find(match => match.id === "demo");
      assert(first && Number.isInteger(first.lastSeq));
      break;
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
  if (!first) throw lastError || new Error("Public app unavailable");
  await new Promise(resolve => setTimeout(resolve, 5000));
  const response = await fetch(`${origin}/api/matches`, { signal: AbortSignal.timeout(15000) });
  assert(response.ok);
  const latest = (await response.json()).find(match => match.id === "demo");
  assert(latest?.lastSeq > first.lastSeq, "Simulator stopped advancing");
  const report = { timestamp: new Date().toISOString(), url: origin, passed: true, fromSeq: first.lastSeq, toSeq: latest.lastSeq, monitoringEnds: new Date(until).toISOString() };
  console.log(JSON.stringify(report));
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `Public health and persisted simulator progression passed: ${first.lastSeq} → ${latest.lastSeq}. Monitoring ends ${report.monitoringEnds}.\n`);
}
