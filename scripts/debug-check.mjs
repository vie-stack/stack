// The whole way of a bug, in headless Chrome: the sample app of scripts/debug/app.ts (a movie catalog on a
// canvas, with a deliberate bug) is recorded while a person's keys, clicks and typing are played, the bug is
// marked and sent from the overlay with a remote's keys to a real receiver that wants a code, and the
// report.md and recording.json it wrote are read back.
//
// It checks that the report holds what finding the bug needs (the steps with the cards' names, the failed
// request, the error with its stack, the state), that no typed text and no secret is in any file, that the
// app never saw the overlay's keys, and that stop() puts the page back.
//
// Run `pnpm build` first (CHROME_PATH if Chrome is not in a usual place). `--print` prints the report,
// `--out <dir>` keeps the files.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startReceiver } from "@js-stack/debug/node";
import { chromium } from "playwright-core";
import { rolldown } from "rolldown";

const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));

const bundle = await rolldown({ input: fileURLToPath(new URL("./debug/app.ts", import.meta.url)), logLevel: "silent" });
const { output } = await bundle.generate({ format: "iife" });
await bundle.close();

const PAGE = `<!doctype html><title>Movie catalog</title>
<label>Search <input id="search"></label>
<label>Sort <select id="sort"><option>Title<option>Year<option>Price</select></label>
<button id="refresh"><span>Refresh</span></button>
<p id="status"></p><canvas width="640" height="240"></canvas>
<script src="/app.js"></script>`;
const app = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split("?")[0]);
  const send = (status, type, body) => res.writeHead(status, { "content-type": type }).end(body);
  if (path === "/app.js") send(200, "text/javascript", output[0].code);
  else if (path === "/api/movies/Dune") send(404, "application/json", '{"error":"not in this region"}');
  else if (path.startsWith("/api/")) send(200, "application/json", '{"price":{"amount":3.5,"currency":"EUR"}}');
  else send(200, "text/html", PAGE);
});
await new Promise((done) => app.listen(0, "127.0.0.1", done));

const keepAt = process.argv.indexOf("--out");
const out = keepAt > 0 ? process.argv[keepAt + 1] : mkdtempSync(join(tmpdir(), "debug-check-"));
const receiver = await startReceiver({ out, port: 0, lan: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const failures = [];
const check = (ok, what) => (ok ? console.log(`  ok   ${what}`) : (failures.push(what), console.log(`  FAIL ${what}`)));

try {
  const page = await browser.newPage();
  const native = await page.evaluate(() => [String(window.fetch), String(history.pushState), String(console.log)]);
  await page.goto(`http://127.0.0.1:${app.address().port}/?receiver=${encodeURIComponent(receiver.urls[0])}`);

  // What a person does: a search, another order, then the remote, to the third movie, and OK.
  await page.click("#search");
  await page.keyboard.type("my private words", { delay: 15 });
  await page.selectOption("#sort", { index: 2 });
  await page.click("#refresh span");
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(150);
  const failed = page.waitForResponse((r) => r.status() === 404);
  await page.keyboard.press("ArrowRight");
  await failed;
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);

  // The overlay, by keys only.
  const before = page.url();
  await page.keyboard.press("F9");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("Pressing OK on Dune does nothing");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  check((await page.textContent('[role="status"]')) === "Bug marked. Now export it.", "a bug is marked with the keys");
  while ((await page.evaluate(() => document.activeElement.textContent)) !== "Send to developer")
    await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.body.textContent.includes("6-digit code"));
  await page.keyboard.type(receiver.code);
  await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.startsWith("Sent."));
  await page.keyboard.press("Escape");
  check((await page.locator('[role="dialog"]').count()) === 0, "it is sent with the code, and closed");
  check(page.url() === before, "the app saw no key of the overlay");

  const after = await page.evaluate(() => {
    window.recorder.stop();
    return [String(window.fetch), String(history.pushState), String(console.log)];
  });
  check(JSON.stringify(after) === JSON.stringify(native), "stop() puts back fetch, history and console");

  const folders = readdirSync(out).filter((name) => name !== ".gitignore");
  check(folders.length === 1, "the receiver wrote one report");
  const read = (name) => readFileSync(join(out, folders[0], name), "utf8");
  const report = read("report.md");
  const all = report + read("recording.json");
  const has = (text, what) => check(text instanceof RegExp ? text.test(report) : report.includes(text), what);
  has("Pressing OK on Dune does nothing", "the report has the person's note");
  has(/First uncaught error.*TypeError: .*amount.*openMovie/, "the error and the function it came from");
  has(/Right before it.*Enter.*MovieCard "Dune"/, "the key and the card before it");
  has(/## Failed requests\n[\s\S]*GET .*\/api\/movies\/Dune.*404/, "the failed request");
  has(
    /## Steps to reproduce[\s\S]*Type 16 characters in input "Search"[\s\S]*Choose option 3 of 3[\s\S]*Click button "Refresh"/,
    "the steps",
  );
  has("not in this region", "the state shows what the server answered");
  check(!/private|words/.test(all), "no typed text in any file");
  check(!/s3cr3t/.test(all) && report.includes("session_token=[masked]"), "no secret of an address in any file");
  check(report.length <= 16000, `the report fits a chat (${report.length} characters)`);
  const picture = readFileSync(join(out, folders[0], "screenshot.png"));
  check(picture.subarray(1, 4).toString() === "PNG", "the picture of the canvas");
  if (process.argv.includes("--print")) console.log(`\n${report}`);
  if (keepAt > 0) console.log(`Files in ${join(out, folders[0])}`);
} finally {
  await browser.close();
  await receiver.close();
  app.close();
  if (keepAt < 0) rmSync(out, { recursive: true, force: true });
}
if (failures.length) {
  console.error(`Debug check failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("Debug check passed.");
