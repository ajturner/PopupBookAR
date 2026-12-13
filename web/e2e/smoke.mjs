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
  const labels = await page.evaluate(() => window.lens.scene.labels);
  check("lens: names nearby features with their distance", labels.length > 1 && labels.every((text) => / \d+ m$/.test(text)), labels.slice(0, 3).join(", "));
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
    // Let the sheet finish closing: opening another mid-transition confuses focus handling.
    await page.waitForTimeout(800);
  }

  const descriptions = () =>
    page.evaluate(() => [...document.querySelectorAll("#layer-list calcite-list-item")].map((item) => item.getAttribute("description") ?? ""));
  const within = /· \d+ within 250 m/;

  // Match a marker to the real world: tap it, then tap where it belongs.
  if (target) {
    await page.click("#open-align");
    await page.click("#match");
    await page.waitForTimeout(600);
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(300);
    const prompt = (await page.textContent("#guide-text")) ?? "";
    check("lens: asks where a tapped marker really is", prompt.startsWith("Now tap the ground"), prompt);
    const spot = { x: 150, y: 520 };
    const key = await page.evaluate(({ x, y }) => window.lens.scene.tapAt(x, y).feature?.key, target);
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(600);
    const moved = await page.evaluate((k) => window.lens.scene.screenPosition(k), key);
    const off = moved ? Math.hypot(moved.x - spot.x, moved.y - spot.y) : Infinity;
    check("lens: moves a matched marker to where it was tapped", off < 4, `${off.toFixed(1)} px away`);
    check("lens: counts the match", (await page.evaluate(() => window.lens.scene.matchCount)) === 1);
    await page.click("#guide-done");
  }

  await page.click("#open-layers");
  // Wait for every found layer to report how much it has nearby.
  await page.waitForFunction(
    () => {
      const texts = [...document.querySelectorAll("#layer-list calcite-list-item")].map((item) => item.getAttribute("description") ?? "");
      return texts.some((text) => /· [1-9]\d* within 250 m/.test(text)) && !texts.some((text) => /checking|loading|Looking/.test(text));
    },
    null,
    { timeout: 90_000 },
  ).catch(() => {});
  const summary = await page.textContent("#sources-summary");
  check("lens: picks a Hub site for this place", /^From /.test(summary ?? ""), summary ?? "");
  const counted = (await descriptions()).filter((text) => within.test(text));
  check("lens: says how much each layer has nearby", counted.length > 1, `${counted.length} layers counted`);
  const eventsText = await page.evaluate(() => document.querySelector('#layer-list calcite-list-item[label="Events near you"]')?.getAttribute("description") ?? "");
  check("lens: looks for events near you", /upcoming within 3(\.0)? km/.test(eventsText), eventsText);

  // Sources: the sites covering this place, one of which becomes a favourite.
  await page.click("#open-sources");
  await page.waitForFunction(() => document.querySelectorAll("#site-list calcite-list-item").length > 1, null, { timeout: 30_000 }).catch(() => {});
  const sites = await page.evaluate(() => [...document.querySelectorAll("#site-list calcite-list-item")].map((item) => item.getAttribute("label")));
  check("lens: lists Hub sites covering the location", sites.length > 1, sites.slice(0, 3).join(", "));
  // The sheet is still sliding up; a click aimed at where the star was a moment ago misses it.
  await page.waitForTimeout(800);
  await page.locator("#site-list .favorite-toggle").first().click();
  await page.waitForTimeout(300);
  const favorites = await page.evaluate(() => window.lens.book.listFavorites().map((site) => site.title));
  check("lens: stars a site as a favourite", favorites.length === 1, favorites.join(", "));

  // Everything chosen should still be there after leaving and coming back.
  await page.reload();
  await page.waitForFunction(() => window.lens?.scene.featureCount > 0, null, { timeout: 60_000 }).catch(() => {});
  const kept = await page.evaluate(() => ({
    favorites: window.lens.book.listFavorites().map((site) => site.title),
    layers: [...window.lens.active.keys()],
  }));
  check("lens: remembers favourites", kept.favorites.join() === favorites.join(), kept.favorites.join(", "));
  check("lens: remembers the layers that were on", kept.layers.includes("dc-trees"), kept.layers.join(", "));
  check("lens: has no script errors", errors.length === 0, errors.join("; "));
  await page.close();
}

/** Areas and lines: boundaries drawn, and the area you stand in named at the top. */
async function testLensAreas(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await context.addInitScript(() =>
    localStorage.setItem(
      "lens.layers",
      JSON.stringify([
        {
          id: "dc-wards",
          title: "Ward boundaries (2012)",
          source: "DC Office of Planning",
          url: "https://services.arcgis.com/bkrWlSKcjUDFDtgw/arcgis/rest/services/DC_Wards_2012/FeatureServer/0",
          labelField: "NAME",
          radius: 50,
        },
      ]),
    ),
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${BASE}/lens.html?lat=38.8895&lon=-77.0022`);
  await page.waitForFunction(() => window.lens?.scene.inside.length > 0, null, { timeout: 60_000 }).catch(() => {});
  const inside = await page.evaluate(() => window.lens.scene.inside.map((feature) => feature.label));
  check("lens: knows which area you are standing in", inside.join() === "Ward 6", inside.join(", "));
  await page.click("#explore");
  const chip = (await page.locator("#inside calcite-button").first().textContent().catch(() => "")) ?? "";
  check("lens: names that area at the top of the view", chip.includes("In Ward 6"), chip);
  await page.locator("#inside calcite-button").first().click();
  await page.waitForFunction(() => document.querySelectorAll("#feature-list calcite-list-item").length > 0, null, { timeout: 30_000 }).catch(() => {});
  check("lens: opens the area's details from its name", (await page.locator("#feature-list calcite-list-item").count()) > 0);
  check("lens areas: has no script errors", errors.length === 0, errors.join("; "));
  await context.close();
}

/** A Parfocal link from FieldKey: a place, the tree inventory, a subject to highlight, and the way back. */
async function testLensLink(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const link =
    "lens.html?lat=38.89292&lng=-77.0021&radius=200&label=Ironwood+on+Capitol+Hill&src.trees=dc-trees" +
    "&subject=inaturalist/taxon/54768&from=fieldkey&return=https://ajturner.github.io/fieldkey/trees/%23/taxon/54768";
  await page.goto(`${BASE}/${link}`);
  // Events can draw first; wait for the trees themselves.
  await page.waitForFunction(() => window.lens?.scene.features.some((f) => f.emphasis), null, { timeout: 60_000 }).catch(() => {});
  const state = await page.evaluate(() => ({
    layers: [...window.lens.active.keys()],
    emphasized: window.lens.scene.features.filter((f) => f.emphasis).map((f) => f.label),
    status: document.getElementById("status-location").textContent,
    back: { hidden: document.getElementById("back").hidden, href: document.getElementById("back").href, text: document.getElementById("back").textContent },
  }));
  check("lens link: opens the linked tree layer", state.layers.includes("dc-trees"), state.layers.join(", "));
  check("lens link: highlights the subject's trees", state.emphasized.length > 0 && state.emphasized.every((l) => l === "Ironwood"), state.emphasized.slice(0, 3).join(", "));
  check("lens link: names the linked place", state.status.includes("Ironwood on Capitol Hill"), state.status);
  check("lens link: offers the way back", !state.back.hidden && state.back.text === "FieldKey" && state.back.href.includes("fieldkey"), state.back.text);

  // Open the nearest highlighted tree: its sheet links on to FieldKey and NatureScope.
  const key = await page.evaluate(() => window.lens.scene.features.find((f) => f.emphasis)?.key);
  await page.evaluate((k) => window.lens.showFeature?.(k), key);
  await page.waitForFunction(() => document.querySelectorAll("#feature-list calcite-list-item[data-href]").length > 0, null, { timeout: 30_000 }).catch(() => {});
  const hrefs = await page.evaluate(() => [...document.querySelectorAll("#feature-list calcite-list-item[data-href]")].map((item) => item.dataset.href));
  check("lens link: links the tree to FieldKey's page for it", hrefs.some((h) => h.startsWith("https://ajturner.github.io/fieldkey/trees/?") && h.endsWith("#/taxon/54768")), hrefs[0] ?? "none");
  check("lens link: links the spot to NatureScope", hrefs.some((h) => h.startsWith("https://naturescope.netlify.app/?") && h.endsWith("#/here")), hrefs[1] ?? "none");
  check("lens link: has no script errors", errors.length === 0, errors.join("; "));
  await context.close();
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
  await testLensAreas(browser);
  await testLensLink(browser);
  await browser.close();
} finally {
  server.kill();
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
