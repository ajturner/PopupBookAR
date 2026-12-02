/**
 * End-to-end smoke test of the production build in headless Chromium.
 *
 *   npm run build && npm run test:e2e
 *
 * The designer checks are self-contained. The lens checks read live data from
 * ArcGIS Hub and DC's public feature services, so they need network access.
 * First run only: `npx playwright install chromium`.
 */
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const PORT = 4179;
const BASE = `http://127.0.0.1:${PORT}`;

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], {
  stdio: "ignore",
});

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Preview server did not start. Run `npm run build` first.");
}

let failures = 0;
function check(name, condition, detail = "") {
  if (!condition) failures++;
  console.log(`${condition ? "ok  " : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

async function open(browser, path, viewport) {
  const page = await browser.newPage({ viewport, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${BASE}/${path}`);
  return { page, errors };
}

async function testHome(browser) {
  const { page, errors } = await open(browser, "index.html", { width: 390, height: 780 });
  check("home links to both experiences", (await page.locator("a.choice").count()) === 2);
  check("home has no script errors", errors.length === 0, errors.join("; "));
  await page.close();
}

async function testDesigner(browser, name, viewport) {
  const { page, errors } = await open(browser, "designer.html", viewport);
  await page.waitForFunction(() => window.designer?.state()?.cards.length === 9, null, { timeout: 30_000 }).catch(() => {});
  await page.click("#use-demo");
  await page.waitForTimeout(800);

  const first = await page.evaluate(() => window.designer.state());
  check(`designer ${name}: finds all nine cards on the demo table`, first?.cards.length === 9, `${first?.cards.length}`);
  check(`designer ${name}: anchors the layout to the site card`, first?.anchored === true);
  check(`designer ${name}: adds up the cost`, first?.evaluation.spent === 415_000, `${first?.evaluation.spent}`);
  const reasons = first?.evaluation.notes.map((note) => note.reason) ?? [];
  check(`designer ${name}: reports the pond beside the playground`, reasons.includes("Open water beside small children"));

  // Tracked positions should agree with where the virtual cards really are.
  const worst = await page.evaluate(() => {
    const truth = window.designer.table().truth();
    return Math.max(
      ...window.designer.tracked().map((card) => {
        const actual = truth.find((t) => t.markerId === card.markerId).position;
        return Math.hypot(card.position[0] - actual[0], card.position[1] - actual[1], card.position[2] - actual[2]);
      }),
    );
  });
  check(`designer ${name}: places models within 4 cm of the cards`, worst < 0.04, `${(worst * 1000).toFixed(1)} mm`);

  // Moving the pond away from the playground should lift the penalty.
  await page.evaluate(() => window.designer.table().moveCard(40, 0.02, 0.19));
  await page.waitForFunction(
    () => !window.designer.state().evaluation.notes.some((note) => note.reason === "Open water beside small children"),
    null,
    { timeout: 10_000 },
  ).catch(() => {});
  const second = await page.evaluate(() => window.designer.state());
  check(`designer ${name}: lifts the penalty when the pond is moved`, second.evaluation.indicators.play === first.evaluation.indicators.play + 2, `play ${first.evaluation.indicators.play} → ${second.evaluation.indicators.play}`);
  check(`designer ${name}: shows the score`, (await page.textContent("#score")) === String(second.evaluation.score));

  if (await page.locator("#details").isHidden()) await page.click("#toggle-details");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  check(`designer ${name}: saves the design as a file`, /^park-design-.*\.json$/.test(download.suggestedFilename()), download.suggestedFilename());
  check(`designer ${name}: has no script errors`, errors.length === 0, errors.join("; "));
  await page.close();
}

async function testCards(browser) {
  const { page, errors } = await open(browser, "cards.html", { width: 1000, height: 1200 });
  await page.waitForSelector("#deck canvas");
  check("cards: lays out the full printable deck", (await page.locator("#deck canvas").count()) === 23);
  check("cards: has no script errors", errors.length === 0, errors.join("; "));
  await page.close();
}

async function testLens(browser) {
  const { page, errors } = await open(browser, "lens.html", { width: 390, height: 780 });
  await page.waitForFunction(() => window.lens?.scene.featureCount > 0, null, { timeout: 60_000 }).catch(() => {});
  const count = await page.evaluate(() => window.lens?.scene.featureCount ?? 0);
  check("lens: loads street trees around the preview location", count > 0, `${count} features`);
  check("lens: starts in preview mode", (await page.textContent("#status-mode")) === "Preview");

  await page.click("#explore");
  await page.waitForTimeout(1500);
  const target = await page.evaluate(() => {
    for (let x = 10; x < 380; x += 6) {
      for (let y = 200; y < 500; y += 6) if (window.lens.scene.pick(x, y)) return { x, y };
    }
    return null;
  });
  check("lens: draws markers in view", target !== null);
  if (target) {
    await page.mouse.click(target.x, target.y);
    await page.waitForFunction(() => document.querySelectorAll("#feature-list calcite-list-item").length > 0, null, { timeout: 30_000 }).catch(() => {});
    const attributes = await page.locator("#feature-list calcite-list-item").count();
    check("lens: shows a tapped feature's attributes", attributes > 0, `${attributes} attributes`);
    await page.evaluate(() => (document.querySelector("#feature-sheet").open = false));
  }

  await page.click("#open-layers");
  await page.waitForFunction(() => document.querySelectorAll("#hub-list calcite-list-item").length > 0, null, { timeout: 60_000 }).catch(() => {});
  const catalogs = await page.locator("#catalogs calcite-chip").allTextContents();
  check("lens: finds Hub sites covering the location", catalogs.length > 1, catalogs.slice(0, 3).join(", "));
  const layers = await page.locator("#hub-list calcite-list-item").count();
  check("lens: lists layers from the Hub catalog", layers > 0, `${layers} layers`);
  check("lens: has no script errors", errors.length === 0, errors.join("; "));
  await page.close();
}

try {
  await waitForServer();
  // Software rendering so WebGL works on machines without a GPU.
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
  await testHome(browser);
  await testDesigner(browser, "desktop", { width: 1280, height: 800 });
  await testDesigner(browser, "phone", { width: 390, height: 780 });
  await testCards(browser);
  await testLens(browser);
  await browser.close();
} finally {
  server.kill();
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
