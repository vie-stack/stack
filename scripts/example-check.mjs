// Runs the built example in headless Chrome, as `pnpm dev` does but on the production build.
//
// @js-stack/micro, with ?direct (the host loads examples/hello from its mf-manifest.json on :5181):
//
// 1. MiniApp renders the mini app's component in the host's tree, and it reacts to a press.
// 2. solid-js and @solidjs/web are loaded once, from the host (shared singletons).
// 3. host.mount draws it into an element; unmount empties the element.
// 4. A mini app that does not load shows the host's fallback.
// 5. A mini app whose manifest needs a newer solid-js is refused with the compat message, and none
//    of its code is fetched.
//
// @js-stack/hot-update (the host's default: the built-in copy in examples/host/dist/builtin, the
// releases of examples/host/scripts/release.mjs on the example CDN at :5182). One browser profile
// is one TV: its IndexedDB persists across reloads, which are app restarts.
//
// 6. First start runs the built-in 1.0.0 and downloads 2.0.0 (production) in the background.
// 7. The next start runs 2.0.0 from IndexedDB, fetches no file, and reports ready; every module of
//    the mini app is a blob: URL made from verified bytes (no script request for its code).
// 8. Offline (the CDN unreachable), the app still starts on the stored 2.0.0.
// 9. A tampered manifest is refused (BAD_SIGNATURE); a tampered file is refused (BAD_FILE).
// 10. beta (3.0.0, never reports ready): it runs once, misses its ready timeout, and the next start
//     rolls back to 2.0.0; 3.0.0 is then rejected and not downloaded again.
// 11. next (2.1.0, needs shell 9.0.0): "needs store update", nothing downloaded.
// 12. kill (the kill switch): the next start runs the built-in version.
// 13. The JavaScript crypto fallback (?jscrypto) verifies and runs the same releases.
// 14. Under the Content-Security-Policy `hot-update csp` prints for the store package, the
//     built-in copy and a stored version run with no CSP violation.
//
// Run `pnpm build` first. Chrome: CHROME_PATH, else the usual install paths.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { contentSecurityPolicy } from "@js-stack/hot-update/node";

const root = fileURLToPath(new URL("..", import.meta.url));
const CHROMES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);
const executablePath = CHROMES.find((p) => existsSync(p));
if (!executablePath) {
  console.error(`No Chrome found: set CHROME_PATH (looked in ${CHROMES.join(", ")}).`);
  process.exit(1);
}

// The host's preview server also starts the example CDN on :5182 (examples/host/vite.config.js).
const servers = [
  await preview({ root: root + "examples/hello", logLevel: "silent" }),
  await preview({ root: root + "examples/host", logLevel: "silent" }),
];
const browser = await chromium.launch({ executablePath, headless: true });
const failures = [];
const check = (ok, what) => (ok ? console.log(`  ok   ${what}`) : (failures.push(what), console.log(`  FAIL ${what}`)));

try {
  const page = await browser.newPage();
  const requests = [];
  const pageErrors = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto("http://localhost:5180/?direct");

  await page.waitForSelector("#solid-slot .hello", { timeout: 15000 });
  check((await page.textContent("#solid-slot h2")) === "Hello, shell!", "MiniApp renders the mini app's component");
  await page.click("#solid-slot .hello button");
  await page.waitForFunction(() => document.querySelector("#solid-slot button")?.textContent === "Pressed 1 times");
  check(true, "the mini app reacts to a press inside the host's tree");

  const shared = await page.evaluate(() => {
    const out = [];
    const all = window.__FEDERATION__.__SHARE__;
    for (const inst of Object.keys(all))
      for (const scope of Object.keys(all[inst]))
        for (const pkg of Object.keys(all[inst][scope]))
          for (const v of Object.keys(all[inst][scope][pkg]))
            out.push(`${pkg}@${v} from ${all[inst][scope][pkg][v].from}`);
    return [...new Set(out)];
  });
  const fromHost = shared.every((s) => s.endsWith("from shell"));
  check(fromHost && shared.length === 2, `solid-js and @solidjs/web come from the host only (${shared.join(", ")})`);
  const ownCopies = requests.filter((u) => u.includes(":5181") && u.includes("prebuild"));
  check(ownCopies.length === 0, "the mini app fetched no copy of its own of a shared package");

  await page.click("text=host.mount");
  await page.waitForSelector("#mount-slot .hello", { timeout: 10000 });
  check(
    (await page.textContent("#mount-slot h2")) === "Hello, mount()!",
    "host.mount draws the mini app into an element",
  );
  await page.click("text=unmount");
  await page.waitForFunction(() => document.querySelector("#mount-slot").childElementCount === 0);
  check(true, "unmount empties the element");

  await page.click("text=missing (falls back)");
  await page.waitForSelector("#solid-slot .error", { timeout: 15000 });
  check(
    (await page.textContent("#solid-slot")).startsWith('Fallback: Mini app "missing" failed to load'),
    "a mini app that does not load shows the fallback",
  );
  check(pageErrors.length === 0, `no uncaught page error (${pageErrors.join("; ") || "none"})`);

  // The same mini app, with a manifest that asks for a newer solid-js than the host has.
  const page2 = await browser.newPage();
  const after = [];
  await page2.route("http://localhost:5181/mf-manifest.json", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const s of json.shared) if (s.name === "solid-js") s.requiredVersion = "^2.9.0";
    await route.fulfill({ response, json });
  });
  page2.on("request", (r) => r.url().includes(":5181") && !r.url().endsWith("mf-manifest.json") && after.push(r.url()));
  await page2.goto("http://localhost:5180/?direct");
  await page2.waitForSelector("#solid-slot .error", { timeout: 15000 });
  const text = await page2.textContent("#solid-slot");
  check(
    text.includes("solid-js: needs ^2.9.0, the host has 2.0.5"),
    "a mini app needing a newer singleton is refused with the compat message",
  );
  check(after.length === 0, "no code of the refused mini app is fetched");

  await hotUpdateChecks();
} finally {
  await browser.close();
  await Promise.all(servers.map((s) => s.close()));
}

// One TV: a browser context (its IndexedDB persists across pages and reloads).
async function hotUpdateChecks() {
  console.log("hot-update:");
  const tv = await browser.newContext();
  const page = await tv.newPage();
  const requests = [];
  const errors = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("pageerror", (e) => errors.push(e.message));
  const text = (sel) => page.textContent(sel);
  const update = (re) =>
    page.waitForFunction((src) => new RegExp(src).test(document.querySelector("#update").textContent), re.source, {
      timeout: 15000,
    });
  const start = async (query = "") => {
    requests.length = 0;
    await page.goto(`http://localhost:5180/${query}`);
    await page.waitForSelector("#solid-slot .hello", { timeout: 15000 });
    await page.waitForFunction(() => !document.querySelector("#launch").textContent.startsWith("Starting"));
  };
  const version = () => page.getAttribute("#solid-slot .hello", "data-version");
  const cdnFiles = () => requests.filter((u) => u.startsWith("http://localhost:5182/") && u.includes("/files/"));
  const scripts = () => requests.filter((u) => /\.js($|\?)/.test(u) && !u.startsWith("http://localhost:5180/"));

  // 6. First start: built-in, then download.
  await start();
  check(
    (await text("#launch")) === "Running hello 1.0.0 (built-in)" && (await version()) === "1.0.0",
    "first start runs the built-in 1.0.0",
  );
  await update(/^2\.0\.0 is ready/);
  check(cdnFiles().length > 0, `2.0.0 is downloaded in the background (${cdnFiles().length} files)`);

  // 7. Restart: stored 2.0.0, nothing downloaded, ready, every module from verified blobs.
  await start();
  check(
    (await text("#launch")) === "Running hello 2.0.0 (stored)" && (await version()) === "2.0.0",
    "the next start runs 2.0.0 from IndexedDB",
  );
  check(cdnFiles().length === 0, "no file is fetched again");
  await page.waitForFunction(() => document.querySelector("#ready").textContent === "yes");
  check(true, "2.0.0 reports ready (markReady)");
  check(scripts().length === 0, `no script of the mini app is requested by URL (${scripts().join(", ") || "none"})`);
  const loads = await page.evaluate(() => Object.keys(self.__tvHotUpdate || {}));
  check(loads.length === 1, `the mini app runs from blob: modules made by hot-update (${loads.join(", ")})`);
  await page.click("#solid-slot .hello button");
  await page.waitForFunction(() => document.querySelector("#solid-slot button")?.textContent === "Pressed 1 times");
  check(true, "the stored version reacts to a press");

  // 8. Offline.
  await tv.route("http://localhost:5182/**", (route) => route.abort("internetdisconnected"));
  await start();
  check(
    (await text("#launch")) === "Running hello 2.0.0 (stored)" && (await version()) === "2.0.0",
    "offline, the app starts on the stored 2.0.0",
  );
  await update(/^error DOWNLOAD_FAILED/);
  check(true, "offline, the update check reports DOWNLOAD_FAILED and changes nothing");
  await tv.unroute("http://localhost:5182/**");

  // 9. Tampering.
  await tv.route("http://localhost:5182/hello/production.json", async (route) => {
    const response = await route.fetch();
    const signed = await response.json();
    const payload = JSON.parse(signed.payload);
    payload.version = "6.6.6";
    signed.payload = JSON.stringify(payload);
    await route.fulfill({ response, json: signed });
  });
  await start();
  await update(/^error BAD_SIGNATURE/);
  check(true, "a manifest changed after signing is refused (BAD_SIGNATURE)");
  await tv.unroute("http://localhost:5182/hello/production.json");
  await tv.route("http://localhost:5182/hello/files/**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.body()).toString() + "\n;alert(1)" });
  });
  await start("?channel=beta&readyTimeout=60000");
  await update(/^error BAD_FILE/);
  check(true, "a file changed on the CDN is refused (BAD_FILE)");
  await tv.unroute("http://localhost:5182/hello/files/**");

  // 10. Rollback.
  await start("?channel=beta&readyTimeout=1500");
  await update(/^3\.0\.0 is ready/);
  await start("?channel=beta&readyTimeout=1500");
  check(
    (await text("#launch")) === "Running hello 3.0.0 (stored)" && (await version()) === "3.0.0",
    "beta: the next start runs 3.0.0",
  );
  await update(/^not-ready 3\.0\.0/);
  check((await text("#ready")) === "not yet", "3.0.0 never reports ready, and misses its ready timeout");
  await start("?channel=beta&readyTimeout=1500");
  check(
    (await text("#launch")) === "Running hello 2.0.0 (stored), rolled back from 3.0.0 (not-ready)" &&
      (await version()) === "2.0.0",
    "the start after it rolls back to the last good 2.0.0",
  );
  await update(/^rejected 3\.0\.0/);
  check(cdnFiles().length === 0, "3.0.0 is rejected from then on and not downloaded again");

  // 11. Needs a store update.
  await start("?channel=next");
  await update(/^2\.1\.0 needs a store update \(shell 9\.0\.0\)/);
  check(cdnFiles().length === 0, "next (2.1.0 needs shell 9.0.0): needs a store update, nothing downloaded");

  // 12. Kill switch.
  await start("?channel=kill");
  await update(/^killed/);
  await start("?channel=kill");
  check(
    (await text("#launch")).startsWith("Running hello 1.0.0 (built-in)") && (await version()) === "1.0.0",
    "kill switch: the next start runs the built-in 1.0.0",
  );
  check(errors.length === 0, `no uncaught page error (${errors.join("; ") || "none"})`);
  await tv.close();

  // 13. The JavaScript crypto fallback, on a new TV.
  const tv2 = await browser.newContext();
  const p2 = await tv2.newPage();
  await p2.goto("http://localhost:5180/?jscrypto");
  await p2.waitForFunction(
    () => (document.querySelector("#update")?.textContent ?? "").startsWith("2.0.0 is ready"),
    null,
    {
      timeout: 30000,
    },
  );
  await p2.reload();
  await p2.waitForSelector("#solid-slot .hello[data-version='2.0.0']", { timeout: 15000 });
  check(true, "with ?jscrypto (no crypto.subtle used), the built-in copy and 2.0.0 verify and run");
  await tv2.close();

  // 14. The store package's CSP.
  const csp = contentSecurityPolicy(
    "http://localhost:5182",
    readFileSync(root + "examples/host/dist/index.html", "utf8"),
  );
  // The same build on :5183 with the CSP as a response header (as a TV's store package enforces it).
  const strict = await preview({
    root: root + "examples/host",
    logLevel: "silent",
    preview: { port: 5183, strictPort: true, headers: { "content-security-policy": csp } },
  });
  servers.push(strict);
  const tv3 = await browser.newContext();
  const p3 = await tv3.newPage();
  const violations = [];
  p3.on("console", (m) => /Content Security Policy/i.test(m.text()) && violations.push(m.text()));
  await p3.goto("http://localhost:5183/");
  await p3.waitForSelector("#solid-slot .hello[data-version='1.0.0']", { timeout: 15000 });
  await p3.waitForFunction(
    () => (document.querySelector("#update")?.textContent ?? "").startsWith("2.0.0 is ready"),
    null,
    {
      timeout: 15000,
    },
  );
  await p3.reload();
  await p3.waitForSelector("#solid-slot .hello[data-version='2.0.0']", { timeout: 15000 });
  check(
    violations.length === 0,
    `under the CSP of \`hot-update csp\`, both versions run (violations: ${violations.length})`,
  );
  await tv3.close();
}

if (failures.length) {
  console.error(`Example check failed: ${failures.length} check(s).`);
  process.exit(1);
}
console.log("Example check passed: the host loads, mounts, falls back, refuses, updates and rolls back as documented.");
