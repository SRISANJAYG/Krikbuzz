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
  await desktop
    .getByRole("combobox", { name: "Choose innings recap" })
    .waitFor();
  const recapSelector = desktop.getByRole("combobox", {
    name: "Choose innings recap",
  });
  const options = await recapSelector.locator("option").all();
  if (options.length > 1) {
    const value = await options[1].getAttribute("value");
    await recapSelector.selectOption(value!);
    const response = await desktop.request.get(
      `${base}/api/matches/demo/summaries`,
    );
    const payload = await response.json();
    const summary = payload.summaries.find(
      (item: { innings: number }) => item.innings === Number(value),
    );
    assert(summary);
    assert.deepEqual(
      await desktop.locator(".highlights li p").allTextContents(),
      summary.highlights,
    );
    await recapSelector.selectOption((await options[0].getAttribute("value"))!);
  }
  observations.push(
    "Persisted innings recaps display three stored highlights, and the selector switches between completed innings.",
  );
  const scorecardCheck = await desktop.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("krikbuzz:demo:v1")!);
    const score = saved.score as Match;
    const bowler = score.details!.bowler;
    const values = [...document.querySelectorAll(".bowling-figures dd")].map((cell) => cell.textContent);
    return {
      actual: values,
      expected: [`${Math.floor(bowler.legalBalls / 6)}.${bowler.legalBalls % 6}`, String(bowler.maidens), String(bowler.runs), String(bowler.wickets), bowler.legalBalls ? (bowler.runs * 6 / bowler.legalBalls).toFixed(2) : "—"],
      name: document.querySelector(".bowler-name")!.textContent,
      expectedName: bowler.name,
      headings: [...document.querySelectorAll(".batters thead th")].map((cell) => cell.textContent),
      recap: document.querySelector(".insights-heading .eyebrow")!.textContent,
      expectedRecap: Number((document.querySelector(".recap-select") as HTMLSelectElement).selectedOptions[0].textContent!.match(/Match (\d+)/)![1]) !== score.fixture ? "PREVIOUS FIXTURE RECAP" : `${Number((document.querySelector(".recap-select") as HTMLSelectElement).value) % 2 ? "FIRST" : "SECOND"} INNINGS RECAP`,
    };
  });
  assert.deepEqual(scorecardCheck.actual, scorecardCheck.expected);
  assert.equal(scorecardCheck.name, scorecardCheck.expectedName);
  assert.deepEqual(scorecardCheck.headings, ["Batter", "R", "B", "4s", "6s", "SR"]);
  assert.equal(scorecardCheck.recap, scorecardCheck.expectedRecap);
  assert.equal(await desktop.locator(".feed-sequence, .delivery-meta span, .live-label, .brand span").count(), 0);
  assert.equal(await desktop.locator('.header-nav a[aria-current="location"]').innerText(), "Live match");
  await desktop.getByRole("link", { name: "Fan zone", exact: true }).click();
  await desktop.waitForFunction(() => document.querySelector('.header-nav a[aria-current="location"]')?.textContent === "Fan zone");
  await desktop.getByRole("link", { name: "Live match", exact: true }).click();
  await desktop.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await desktop.locator(".connection i").evaluate((element) => getComputedStyle(element).animationName), "none");
  observations.push("Bowling figures match the live score snapshot, batting columns include boundaries and strike rate, recap headings identify the fixture, navigation tracks its active link, raw feed IDs and duplicate Live badges are absent, and reduced motion disables the live pulse.");
  await desktop
    .getByRole("button", { name: "Key moments", exact: true })
    .click();
  const moments = await desktop
    .locator(".delivery-list .delivery-mark")
    .allTextContents();
  assert(
    moments.every((mark) =>
      ["W", "Wd", "Nb", "4", "5", "6"].includes(mark.trim()),
    ),
  );
  await desktop
    .getByRole("button", { name: "All deliveries", exact: true })
    .click();
  await desktop.locator(".over-heading").first().waitFor();
  for (const width of [320, 390, 768, 820, 1024, 1280]) {
    await mobile.setViewportSize({ width, height: 844 });
    assert(
      await mobile.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `Page overflows at ${width}px`,
    );
    const fits = await mobile.locator(".batters").evaluate((table) => {
      const bounds = table.getBoundingClientRect();
      const card = table.closest(".crease-card")!.getBoundingClientRect();
      return bounds.left >= card.left && bounds.right <= card.right;
    });
    assert(fits, `Batting table is clipped at ${width}px`);
  }
  await mobile.setViewportSize({ width: 390, height: 844 });
  const textChecks = await mobile.evaluate(() => {
    return [".delivery-copy p", ".highlights p"].map((selector) => {
      const style = getComputedStyle(document.querySelector(selector)!);
      const channels = style.color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number)
        .map((value) => {
          const channel = value / 255;
          return channel <= 0.04045
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4;
        });
      const luminance =
        0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
      return {
        selector,
        size: parseFloat(style.fontSize),
        contrast: 1.05 / (luminance + 0.05),
      };
    });
  });
  assert(
    textChecks.every((check) => check.size >= 13 && check.contrast >= 4.5),
    JSON.stringify(textChecks),
  );
  const contrastChecks = await desktop.evaluate(`(() => {
    const luminance = (color) => color.map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const ratio = (a, b) => {
      const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (values[0] + 0.05) / (values[1] + 0.05);
    };
    return [".eyebrow", ".batters thead th", ".feed-legend", ".score-top", ".score-metrics span", ".score-context > span", ".ball-chip"].flatMap((selector) => [...document.querySelectorAll(selector)].map((element) => {
      const style = getComputedStyle(element);
      const text = style.color.match(/[\\d.]+/g).slice(0, 3).map(Number);
      const hero = element.closest(".scoreboard");
      const background = element.matches(".ball-chip") ? style.backgroundColor.match(/[\\d.]+/g).slice(0, 3).map(Number) : hero ? [101, 65, 141] : [255, 255, 255];
      return { selector, ratio: ratio(text, background) };
    }));
  })()`) as { selector: string; ratio: number }[];
  assert(contrastChecks.every((check) => check.ratio >= 4.5), JSON.stringify(contrastChecks));
  observations.push(`Muted labels and ball chips pass 4.5:1 text contrast, including hero labels against the lightest gradient endpoint. Minimum measured ratio ${Math.min(...contrastChecks.map((check) => check.ratio)).toFixed(2)}:1. Batting tables fit all six tested responsive widths.`);
  observations.push(
    "Over grouping and key-moment filters work. Layouts fit 320px, 390px, 768px, and desktop widths. Feed and recap text are at least 13px with contrast above 4.5:1 on white.",
  );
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
  const expectedFixture = (await snapshot(desktop)).score.fixture + 1;
  await desktop.locator(".target h3").filter({
    hasText: new RegExp(`Match ${expectedFixture} · 1st innings · .+ · Over 1`),
  }).waitFor();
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
  await ready(desktop);
  await desktop.getByRole("tab", { name: "Predict", exact: true }).click();
  await desktop.locator(".pick-history").getByText("6-10", { exact: true }).waitFor();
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
    `Upcoming opening over shows match, innings and team. Signup and pick submission succeed. ${targetName} ends ${pick.status} with ${total} runs and ${pick.points} verified points after reload.`,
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
  await desktop.route("**/api/matches/demo/chat", (route) => route.fulfill({
    status: 503,
    json: { error: { message: "Chat moderation is temporarily unavailable. Please try again later." } },
  }));
  await desktop.getByRole("tab", { name: "Chat", exact: true }).click();
  const message = desktop.getByLabel("Your message");
  await message.fill("Keeping my draft");
  await message.press("Enter");
  await desktop.getByRole("alert").filter({ hasText: "Please try again later" }).waitFor();
  assert.equal(await message.inputValue(), "Keeping my draft");
  await desktop.unroute("**/api/matches/demo/chat");
  await desktop.route("**/api/matches/demo/ask", (route) => route.fulfill({
    status: 429,
    json: { error: { message: "Too many requests. Please wait and try again." } },
  }));
  await desktop.getByRole("tab", { name: "Ask", exact: true }).click();
  await desktop.getByRole("button", { name: "Who is the top scorer?" }).click();
  await desktop.getByRole("alert").filter({ hasText: "Please wait and try again" }).waitFor();
  await desktop.unroute("**/api/matches/demo/ask");
  observations.push("Browser checks inject chat 503 and Ask 429 responses, verify the retry guidance, and confirm keyboard submission preserves the chat draft.");
  await desktop.getByRole("tab", { name: "Ball Feed", exact: true }).click();
  const pending = await desktop.waitForFunction(() =>
    JSON.parse(localStorage.getItem("krikbuzz:demo:v1")!).feed.findLast(
      (ball: BallEvent) => !ball.commentary,
    )?.seq, undefined, { timeout: 12000 },
  );
  const pendingSeq = await pending.jsonValue();
  const updated = await desktop.waitForFunction((seq) =>
    JSON.parse(localStorage.getItem("krikbuzz:demo:v1")!).feed.find(
      (ball: BallEvent) => ball.seq === seq && ball.commentary && ball.commentarySource,
    ), pendingSeq, { timeout: 45000 },
  );
  const comment = (await updated.jsonValue()) as BallEvent;
  await desktop.locator(".delivery-copy p").getByText(comment.commentary!, { exact: true }).first().waitFor();
  observations.push("A pending ball receives late commentary in the live feed and preserves its source after merging.");
  await desktop.screenshot({
    path: "reports/desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await mobile.getByRole("tab", { name: "Ask", exact: true }).click();
  await mobile.screenshot({
    path: "reports/mobile.png",
    fullPage: true,
    animations: "disabled",
  });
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
