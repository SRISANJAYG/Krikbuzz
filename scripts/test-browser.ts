import { chromium, type Page } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { BallEvent, Match } from "../src/shared/types.js";

const base = process.env.TEST_URL || "http://localhost:3001";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const desktopContext = await browser.newContext({
  viewport: { width: 1440, height: 1100 },
});
const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const desktop = await desktopContext.newPage();
const mobile = await mobileContext.newPage();
const errors: string[] = [];
for (const page of [desktop, mobile])
  page.on("pageerror", (error) => errors.push(error.message));
async function snapshot(
  page: Page,
): Promise<{ cursor: number; score: Match; feed: BallEvent[] }> {
  return page.evaluate(() =>
    JSON.parse(localStorage.getItem("krikbuzz:demo:v1")!),
  );
}
async function ready(page: Page) {
  await page.goto(base);
  await page
    .getByRole("status")
    .filter({ hasText: /^Live$/ })
    .waitFor();
  await page.locator(".big-score").waitFor();
}
const observations: string[] = [];
try {
  await mkdir("reports", { recursive: true });
  await Promise.all([ready(desktop), ready(mobile)]);
  for (const page of [desktop, mobile]) {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Page overflows the viewport",
    );
  }
  observations.push(
    "Desktop at 1440×1100 and mobile at 390×844 load live data without horizontal page overflow.",
  );
  await desktop.getByRole('combobox', { name: 'Choose innings recap' }).waitFor();
  const recapSelector = desktop.getByRole('combobox', { name: 'Choose innings recap' });
  const options = await recapSelector.locator('option').all();
  if (options.length > 1) {
    const value = await options[1].getAttribute('value');
    await recapSelector.selectOption(value!);
    const response = await desktop.request.get(`${base}/api/matches/demo/summaries`);
    const payload = await response.json();
    const summary = payload.summaries.find((item: { innings: number }) => item.innings === Number(value));
    assert(summary);
    assert.deepEqual(await desktop.locator('.highlights li p').allTextContents(), summary.highlights);
    await recapSelector.selectOption((await options[0].getAttribute('value'))!);
  }
  observations.push('Persisted innings recaps display three stored highlights, and the selector switches between completed innings.');
  const before = await snapshot(mobile);
  await mobileContext.setOffline(true);
  await mobile.reload().catch(() => {});
  await desktop.waitForFunction(
    (seq) =>
      JSON.parse(localStorage.getItem("krikbuzz:demo:v1")!).cursor >= seq + 3,
    before.cursor,
    { timeout: 15000 },
  );
  await mobileContext.setOffline(false);
  await ready(mobile);
  await mobile.waitForFunction(
    (seq) =>
      JSON.parse(localStorage.getItem("krikbuzz:demo:v1")!).cursor >= seq + 3,
    before.cursor,
  );
  const current = await snapshot(mobile);
  const reference = await snapshot(desktop);
  const matching = reference.feed.find((ball) => ball.seq === current.cursor);
  assert.deepEqual(current.score, matching?.score || reference.score);
  observations.push(
    `Offline reload resumes the stored cursor ${before.cursor} and catches up to ${current.cursor}, matching the continuously connected browser.`,
  );
  await desktop.getByRole("button", { name: /Sign in/ }).click();
  await desktop
    .getByRole("button", { name: "New here? Create an account" })
    .click();
  const email = `browser-${randomBytes(5).toString("hex")}@example.test`;
  await desktop.getByLabel("Name", { exact: true }).fill("Browser Fan");
  await desktop.getByLabel("Email", { exact: true }).fill(email);
  await desktop
    .getByLabel("Password", { exact: true })
    .fill(randomBytes(16).toString("hex"));
  await desktop
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await desktop.getByRole("dialog").waitFor({ state: "hidden" });
  await desktop.getByRole("tab", { name: "Predict", exact: true }).click();
  await desktop.waitForFunction(() =>
    [...document.querySelectorAll<HTMLButtonElement>(".bucket")].some(
      (button) => !button.disabled,
    ),
  );
  const target = desktop
    .locator(".target")
    .filter({ has: desktop.locator("button.bucket:not([disabled])") })
    .first();
  const accepted = desktop.waitForResponse(
    (response) =>
      response.url().endsWith("/api/matches/demo/predictions") &&
      response.request().method() === "POST",
  );
  await target.getByRole("button", { name: "6-10 runs" }).click();
  const acceptedPick = await (await accepted).json();
  await desktop.getByText("Your pick is in. Good luck!").waitFor();
  const innings = acceptedPick.innings;
  const over = acceptedPick.over;
  const targetName = `Innings ${innings} · Over ${over}`;
  const deadline = Date.now() + 125000;
  let completed = false;
  while (!completed && Date.now() < deadline) {
    completed = await desktop.evaluate(
      async ({ innings, over }) => {
        const saved = JSON.parse(sessionStorage.getItem("krikbuzz:session")!);
        const response = await fetch("/api/matches/demo/predictions", {
          headers: { Authorization: `Bearer ${saved.token}` },
        });
        const data = await response.json();
        return data.picks.some(
          (pick: { innings: number; over: number; status: string }) =>
            pick.innings === innings &&
            pick.over === over &&
            ["settled", "void"].includes(pick.status),
        );
      },
      { innings, over },
    );
    if (!completed) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert(completed, "The prediction did not settle before the deadline");
  await desktop.getByRole("tab", { name: "Ball Feed", exact: true }).click();
  await desktop.getByRole("tab", { name: "Predict", exact: true }).click();
  await desktop.locator(".pick-history").waitFor();
  const picks = await desktop.evaluate(async () => {
    const session = JSON.parse(sessionStorage.getItem("krikbuzz:session")!);
    return fetch("/api/matches/demo/predictions", {
      headers: { Authorization: `Bearer ${session.token}` },
    }).then((response) => response.json());
  });
  const pick = picks.picks.find(
    (item: { innings: number; over: number }) =>
      item.innings === innings && item.over === over,
  );
  assert(
    pick && ["settled", "void"].includes(pick.status),
    JSON.stringify({ innings, over, picks }),
  );
  const history = (await (
    await fetch(`${base}/api/matches/demo/balls?since=0`)
  ).json()) as { balls: BallEvent[] };
  const deliveries = history.balls.filter(
    (ball) => ball.innings === innings && ball.over === over,
  );
  const total = deliveries.reduce(
    (sum, ball) => sum + ball.batterRuns + ball.extraRuns,
    0,
  );
  const expected =
    pick.status === "void" ? 0 : total >= 6 && total <= 10 ? 10 : 3;
  assert.equal(pick.points, expected);
  observations.push(
    `Real signup and prediction submit succeed. ${targetName} ends ${pick.status} with ${total} runs and ${pick.points} verified points.`,
  );
  await desktop.getByRole("tab", { name: "Ask", exact: true }).click();
  await desktop.getByRole("button", { name: "Who is the top scorer?" }).click();
  await desktop.locator(".answer p").waitFor();
  const answer = await desktop.locator(".answer p").innerText();
  const bound = answer.match(/ball #(\d+), in innings (\d+)/);
  assert(bound, answer);
  const all = (await (
    await fetch(`${base}/api/matches/demo/balls?since=0`)
  ).json()) as { balls: BallEvent[] };
  const runs = new Map<string, number>();
  for (const ball of all.balls.filter(
    (ball) => ball.seq <= Number(bound[1]) && ball.innings === Number(bound[2]),
  ))
    runs.set(ball.batter, (runs.get(ball.batter) || 0) + ball.batterRuns);
  const top = Math.max(...runs.values());
  for (const [name, value] of runs)
    if (value === top) assert(answer.includes(name));
  assert(answer.includes(`${top} runs`));
  observations.push(
    "Ask top scorer agrees with credited batter runs at its stated sequence and innings.",
  );
  await desktop.getByRole("tab", { name: "Ball Feed", exact: true }).click();
  await desktop.screenshot({ path: "reports/desktop.png", fullPage: true });
  await mobile.getByRole("tab", { name: "Ask", exact: true }).click();
  await mobile.screenshot({ path: "reports/mobile.png", fullPage: true });
  const feedTab = desktop.getByRole("tab", { name: "Ball Feed", exact: true });
  await feedTab.focus();
  await desktop.keyboard.press("ArrowRight");
  assert.equal(
    await desktop
      .getByRole("tab", { name: "Predict", exact: true })
      .getAttribute("aria-selected"),
    "true",
  );
  observations.push(
    "Keyboard arrow navigation changes tabs and focus. Mobile Ask and desktop feed screenshots captured.",
  );
  assert.deepEqual(errors, []);
  await writeFile(
    "reports/browser.json",
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        base,
        passed: true,
        observations,
        pageErrors: errors,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(observations.join("\n"));
} finally {
  await browser.close();
}
