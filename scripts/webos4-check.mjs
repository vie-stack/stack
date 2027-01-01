// Runs the example as a packaged app on webOS 4 does: opened from `file:`, on an engine with no import()
// and no ES modules (Chrome 53). The shell host and the hello mini app are built with
// `microFederation({ preset: "webos4" })`, hello is released by the hot-update CLI's code as a plain script,
// and a server plays the CDN.
//
// 1. Every script of both builds parses as ES2016 (no import(), async function or object spread) and names
//    no built-in newer than Chrome 53 but the polyfilled ones.
// 2. First start: the built-in 1.0.0 runs, 2.0.0 is downloaded. Next start: 2.0.0 runs from IndexedDB, by a
//    script tag with a blob: URL; the page shares one copy of solid-js, and a press works.
// 3. The same where IndexedDB refuses a write over 20 KB: 2.0.0 runs from localStorage.
// 4. A file changed on the CDN is refused (BAD_FILE) and 1.0.0 stays.
// 5. An update taken during the start (?atstart): 2.0.0 runs in the first start; from a CDN whose files are slow
//    the built-in 1.0.0 runs once the time is over, and 2.0.0 at the next start.
// 6. No crypto.subtle (a page that is not a secure context): jsCrypto verifies 2.0.0, with no BigInt,
//    and a changed file is refused.
// 7. Without hot-update (?direct), micro alone loads the plain script from its server.
// 8. A version whose script throws: the built-in copy runs in the same launch.
// 9. The app itself is updated to a newer built-in version, with no network: that one runs, not the kept one.
// 10. Back to the built-in version by the app's own call.
// 11. With ?cached the stored version's script runs from its URL, out of the HTTP cache, with no request.
// 12. A script the CDN damaged once, kept in the HTTP cache for a year: the next start after the repair gets it.
// 13. hello as several plain scripts (`split: true`), under a Content-Security-Policy with no 'unsafe-eval': built
//     in, then stored, a lazy part of each, every script from a file of the app or a blob: URL; an update of its
//     own code downloads no library again; then to one script and, in another app, from one script to several.
// 14. A changed chunk is refused; a lazy part that throws gives an error the app shows, and the version stays;
//     ?cached runs a split version too.
//
// Chrome is driven by its debugging protocol, so CHROME_PATH may be a real Chromium 53 (a window opens: it has
// no headless mode). On a newer one the built-ins Chrome 53 lacks are taken away before the page's scripts
// run; import() is syntax and cannot be, which is what 1 is for.
//
// Run `pnpm build` first. Chrome: CHROME_PATH, else the usual install paths.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "acorn";
import { build } from "vite";
import { buildRelease, generateKeys } from "@js-stack/hot-update/node";

const root = fileURLToPath(new URL("..", import.meta.url));
const CHROMES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);
const chrome = CHROMES.find((p) => existsSync(p));
if (!chrome) {
  console.error(`No Chrome found: set CHROME_PATH (looked in ${CHROMES.join(", ")}).`);
  process.exit(1);
}
const failures = [];
const check = (ok, what) => (ok ? console.log(`  ok   ${what}`) : (failures.push(what), console.log(`  FAIL ${what}`)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const work = mkdtempSync(join(tmpdir(), "webos4-check-"));
const cdn = join(work, "cdn");
const app = join(work, "app");
let tampered = false;
/** Whether the CDN's `/damaged/` still changes a byte of each script. */
let damaged = true;
/** How many times each file of `/cached/` and `/damaged/` was asked for. */
const asked = {};
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const split = /^\/(split[\w-]+)\/(.*)/.exec(path);
  const file = split
    ? join(work, split[1].replace("-bad", ""), split[2])
    : path.startsWith("/direct/")
      ? join(work, "2.0.0", path.slice("/direct/".length))
      : path.startsWith("/broken/")
        ? join(work, "cdn-broken", path.slice("/broken/".length))
        : join(cdn, path.replace(/^\/(good|bad|slow|cached|damaged)\//, "/"));
  if (!existsSync(file)) return void res.writeHead(404, { "access-control-allow-origin": "*" }).end();
  let data = readFileSync(file);
  if (/^\/(bad|split2-bad)\//.test(req.url) && file.endsWith(".js")) {
    // The same length: only its SHA-256 tells.
    data = Buffer.from(data.toString().replace("Hello, ", "Hacks, "));
    tampered = true;
  }
  if (damaged && path.startsWith("/damaged/") && file.endsWith(".js")) data[data.length - 2] ^= 1;
  if (/^\/(cached|damaged|split\w+)\//.test(path)) asked[path] = (asked[path] || 0) + 1;
  // A CDN's headers: what is in files/ never changes.
  const keep = /^\/(cached\/files|split2\/files|damaged)\//.test(path)
    ? "public, max-age=31536000, immutable"
    : "no-store";
  const send = () => res.writeHead(200, { "access-control-allow-origin": "*", "cache-control": keep }).end(data);
  setTimeout(send, path.startsWith("/slow/files/") ? 3000 : 0);
});

/** Built-ins newer than Chrome 53, with the version that added them. */
const APIS = [
  [/\bObject\.values\b/, "Object.values (54)"],
  [/\bObject\.entries\b/, "Object.entries (54)"],
  [/\bObject\.fromEntries\b/, "Object.fromEntries (73)"],
  [/\bObject\.getOwnPropertyDescriptors\b/, "Object.getOwnPropertyDescriptors (54)"],
  [/\.padStart\(|\.padEnd\(/, "String.prototype.padStart (57)"],
  [/\.finally\(/, "Promise.prototype.finally (63)"],
  [/\.flat\(|\.flatMap\(/, "Array.prototype.flat (69)"],
  [/\bqueueMicrotask\b/, "queueMicrotask (71)"],
  [/\bnew AbortController\b/, "AbortController (66)"],
  [/\.trimStart\(|\.trimEnd\(/, "String.prototype.trimStart (66)"],
  [/\.matchAll\(/, "String.prototype.matchAll (73)"],
  [/\.replaceAll\(/, "String.prototype.replaceAll (85)"],
  [/\bPromise\.(allSettled|any)\b/, "Promise.allSettled (76)"],
  [/\bstructuredClone\b/, "structuredClone (98)"],
  [/\bObject\.hasOwn\b/, "Object.hasOwn (93)"],
  [/\.replaceChildren\(/, "Element.replaceChildren (86)"],
];
const POLYFILLED =
  /Object\.(values|entries|fromEntries|getOwnPropertyDescriptors)|padStart|finally|\.flat |queueMicrotask/;
/** Run in the page before its scripts: a newer Chrome loses what Chrome 53 does not have. */
const OLD_ENGINE = `if (!/Chrome\\/53\\./.test(navigator.userAgent)) {
  for (const k of ["values", "entries", "fromEntries", "getOwnPropertyDescriptors", "hasOwn", "groupBy"]) delete Object[k];
  for (const k of ["padStart", "padEnd", "trimStart", "trimEnd", "matchAll", "replaceAll", "at"]) delete String.prototype[k];
  for (const k of ["flat", "flatMap", "at", "findLast", "toSorted"]) delete Array.prototype[k];
  for (const k of ["allSettled", "any", "withResolvers", "try"]) delete Promise[k];
  delete Promise.prototype.finally;
  for (const k of ["queueMicrotask", "structuredClone", "AbortController", "AbortSignal", "ResizeObserver", "trustedTypes", "scheduler", "BigInt"]) delete window[k];
  for (const k of ["append", "prepend", "before", "after", "replaceWith", "replaceChildren"]) delete Element.prototype[k];
}`;
/** Run in the page before its scripts: the IndexedDB of a packaged app on webOS 4. */
const NO_ROOM = `(function () {
  var put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value) {
    var tx = this.transaction;
    var req = put.apply(this, arguments);
    if (value && value.byteLength > 20000) tx.abort();
    return req;
  };
})();`;

/** Run in the page before its scripts: no crypto.subtle, as in a page that is not a secure context. */
const NO_SUBTLE = `Object.defineProperty(window, "crypto", { value: { getRandomValues: crypto.getRandomValues.bind(crypto) } });`;

/** Opens a page in a Chrome of its own (one profile is one TV) and gives what drives it. */
async function open(url, scripts) {
  const profile = mkdtempSync(join(work, "profile-"));
  // Chosen here: Chromium 53 does not say which one it took.
  const port = await new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
  const args = [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    "--disable-gpu",
    // What a packaged app may do: read its own files.
    "--allow-file-access-from-files",
    "about:blank",
  ];
  const browser = spawn(chrome, args, { stdio: "ignore" });
  let target;
  // A minute at most: an old Chrome is slow to start the first time.
  for (let i = 0; i < 600 && !target; i++) {
    await sleep(100);
    const pages = await fetch(`http://127.0.0.1:${port}/json`).then(
      (r) => r.json(),
      () => [],
    );
    target = pages.find((p) => p.type === "page");
  }
  if (!target) throw new Error("Chrome did not start, or opened no page.");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  const waiting = {};
  const errors = [];
  let id = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting[m.id](m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(JSON.stringify(m.params.exceptionDetails));
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      waiting[++id] = resolve;
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Page.enable");
  await send("Runtime.enable");
  for (const source of scripts) {
    const added = await send("Page.addScriptToEvaluateOnNewDocument", { source });
    if (added.error) await send("Page.addScriptToEvaluateOnLoad", { scriptSource: source });
  }
  const page = {
    errors,
    evaluate: async (expression) =>
      (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.result?.value,
    async until(expression, what) {
      for (let i = 0; i < 300; i++) {
        if (await page.evaluate(`!!(${expression})`)) return true;
        await sleep(50);
      }
      const text = await page.evaluate("document.body && document.body.innerText");
      throw new Error(`${what}: not after 15 s. ${errors.join("\n")}\nThe page:\n${text}`);
    },
    async go(to = url) {
      await send("Page.navigate", { url: "about:blank" });
      await page.until(`location.href === "about:blank"`, "a blank page");
      await send("Page.navigate", { url: to });
      await page.until(`location.protocol === "file:" && document.body`, "the page");
    },
    async close() {
      socket.close();
      const gone = new Promise((resolve) => browser.once("exit", resolve));
      browser.kill("SIGKILL");
      await gone;
    },
  };
  return page;
}

const shows = (selector, text) =>
  `(document.querySelector(${JSON.stringify(selector)}) || {}).textContent === ${JSON.stringify(text)}`;
const has = (selector, text) =>
  `((document.querySelector(${JSON.stringify(selector)}) || {}).textContent || "").indexOf(${JSON.stringify(text)}) >= 0`;

/** Two starts of the app on one TV, and what is where after them. */
async function update(name, noRoom) {
  const page = await open(at("good"), noRoom ? [OLD_ENGINE, NO_ROOM] : [OLD_ENGINE]);
  try {
    await page.go();
    await page.until(shows(".hello .version", "v1.0.0"), `${name}: the built-in copy`);
    await page.until(has("#update", "2.0.0 is ready"), `${name}: the download`);
    // Every script tag of a blob: URL, from here on.
    await page.go();
    await page.until(shows(".hello .version", "v2.0.0"), `${name}: the stored version`);
    await page.until(shows("#ready", "yes"), `${name}: ready`);
    check(
      await page.evaluate(has("#launch", "Running hello 2.0.0 (stored)")),
      `${name}: 1.0.0 built in, then 2.0.0 stored`,
    );
    await page.evaluate(`document.querySelector(".hello button").click()`);
    await page.until(shows(".hello button", "Pressed 1 times"), `${name}: a press`);
    const shared = await page.evaluate(`(function () {
      var out = [], all = window.__FEDERATION__.__SHARE__;
      for (var i in all) for (var s in all[i]) for (var p in all[i][s]) for (var v in all[i][s][p])
        if (out.indexOf(p + " " + all[i][s][p][v].from) < 0) out.push(p + " " + all[i][s][p][v].from);
      return out.sort().join();
    })()`);
    check(shared === "@solidjs/web shell,solid-js shell", `${name}: one copy of Solid, the host's (${shared})`);
    const moved = await page.evaluate(`localStorage.getItem("js-stack-hot-update:moved")`);
    check(noRoom ? moved === "1" : !moved, `${name}: 2.0.0 is kept in ${noRoom ? "localStorage" : "IndexedDB"}`);
    check(page.errors.length === 0, `${name}: no uncaught error (${page.errors.join("; ") || "none"})`);
  } finally {
    await page.close();
  }
}

/** The host without hot-update (`?direct`): micro alone loads the plain script by its manifest URL. */
async function direct() {
  const page = await open(pathToFileURL(join(app, "good/index.html")).href + "?direct", [OLD_ENGINE]);
  try {
    await page.go();
    await page.until(shows(".hello .version", "v2.0.0"), "micro alone");
    check(page.errors.length === 0, "micro alone loads the plain script mini app from its server");
  } finally {
    await page.close();
  }
}

/** An update taken during the start (`?atstart`), in time and not. */
async function atStart() {
  const inTime = await open(at("good", "?atstart=15000"), [OLD_ENGINE]);
  try {
    await inTime.go();
    await inTime.until(shows(".hello .version", "v2.0.0"), "at start: the new version");
    await inTime.until(shows("#ready", "yes"), "at start: ready");
    check(
      (await inTime.evaluate(has("#launch", "Running hello 2.0.0 (stored)"))) &&
        (await inTime.evaluate(has("#update", "up-to-date 2.0.0"))),
      "at start: 2.0.0 runs in the first start",
    );
    check(inTime.errors.length === 0, `at start: no uncaught error (${inTime.errors.join("; ") || "none"})`);
  } finally {
    await inTime.close();
  }
  const late = await open(at("good", `?atstart=1600&cdn=${origin}/slow/`), [OLD_ENGINE]);
  try {
    await late.go();
    await late.until(shows(".hello .version", "v1.0.0"), "at start, slow: the built-in copy");
    check(await late.evaluate(has("#update", "downloading")), "at start, slow: 1.0.0 starts while 2.0.0 downloads");
    await late.until(has("#update", "2.0.0 is ready"), "at start, slow: the download");
    await late.go();
    await late.until(shows(".hello .version", "v2.0.0"), "at start, slow: the next start");
    check(true, "at start, slow: 2.0.0 runs at the next start");
  } finally {
    await late.close();
  }
}

/** No crypto.subtle and no BigInt: `webCrypto() || jsCrypto` of the example takes jsCrypto. */
async function noSubtle() {
  const page = await open(at("good"), [OLD_ENGINE, NO_SUBTLE]);
  try {
    await page.go();
    await page.until(has("#update", "2.0.0 is ready"), "no crypto.subtle: the download");
    await page.go();
    await page.until(shows(".hello .version", "v2.0.0"), "no crypto.subtle: the stored version");
    check(
      await page.evaluate(`!crypto.subtle && typeof BigInt === "undefined"`),
      "no crypto.subtle, no BigInt: 2.0.0 is verified, kept and runs",
    );
  } finally {
    await page.close();
  }
  await tamper([OLD_ENGINE, NO_SUBTLE], "no crypto.subtle: ");
}

async function tamper(scripts = [OLD_ENGINE], name = "") {
  const page = await open(at("good", `?cdn=${origin}/bad/`), scripts);
  try {
    await page.go();
    await page.until(has("#update", "error BAD_FILE"), "a changed file");
    await page.go();
    await page.until(shows(".hello .version", "v1.0.0"), "the built-in copy after a changed file");
    check(
      tampered && (await page.evaluate(has("#launch", "built-in"))),
      name + "a changed file is refused, 1.0.0 stays",
    );
  } finally {
    await page.close();
  }
}

/** A version that throws, one kept from before a store update, and the way back. */
async function faults() {
  const page = await open(at("good", "?cdn=" + origin + "/broken/"), [OLD_ENGINE]);
  try {
    await page.go();
    await page.until(has("#update", "2.5.0 is ready"), "the version that throws: the download");
    await page.go();
    await page.until(shows(".hello .version", "v1.0.0"), "the built-in copy in place of the version that throws");
    await page.until(shows("#ready", "yes"), "the built-in copy is ready");
    check(
      await page.evaluate(has("#launch", "Running hello 1.0.0 (built-in), rolled back from 2.5.0 (load-failed)")),
      "a version whose script throws: the built-in copy runs in the same launch",
    );
    await page.evaluate(`document.querySelectorAll(".updates button")[1].click()`);
    await page.until(has("#update", "rejected 2.5.0"), "a check after it");
    check(true, "the version that throws is not taken again");
    await page.go(at("good"));
    await page.until(has("#update", "2.0.0 is ready"), "the version after the one that throws");
    await page.go(at("good"));
    await page.until(shows(".hello .version", "v2.0.0"), "the version after the one that throws runs");
    await page.until(shows("#ready", "yes"), "it is ready");
    await page.go(at("newer", "?cdn=" + origin + "/none/"));
    await page.until(shows(".hello .version", "v3.0.0"), "the newer built-in version");
    check(
      await page.evaluate(has("#launch", "Running hello 3.0.0 (built-in)")),
      "a newer built-in version runs in place of the kept one, with no network",
    );
    await page.go(at("good"));
    await page.until(has("#update", "2.0.0 is ready"), "the kept version was dropped: it is downloaded again");
    await page.go(at("good", "?cdn=" + origin + "/none/"));
    await page.until(shows(".hello .version", "v2.0.0"), "before going back");
    await page.evaluate(`document.getElementById("go-back").click()`);
    await page.until(shows(".hello .version", "v1.0.0"), "after going back");
    check(await page.evaluate(has("#launch", "Running hello 1.0.0 (built-in)")), "goBackToBuiltin: 1.0.0 runs");
  } finally {
    await page.close();
  }
}

/** The script of a stored version from its URL. */
async function cached() {
  const page = await open(at("good", "?cached&cdn=" + origin + "/cached/"), [OLD_ENGINE]);
  try {
    await page.go();
    await page.until(has("#update", "2.0.0 is ready"), "?cached: the download");
    const entry = Object.keys(asked).filter((path) => /^\/cached\/.*\.js$/.test(path));
    for (let i = 0; i < 3; i++) {
      await page.go();
      await page.until(shows(".hello .version", "v2.0.0"), "?cached: the stored version");
      await page.until(shows("#ready", "yes"), "?cached: ready");
    }
    const ran = await page.evaluate(
      `performance.getEntriesByType("resource").filter(function (e) { return /\\.js$/.test(e.name) && /^http/.test(e.name); }).map(function (e) { return e.name; }).join()`,
    );
    check(ran === origin + entry[0], `?cached: 2.0.0 runs from its URL (${ran || "it did not"})`);
    check(entry.length === 1 && asked[entry[0]] === 1, `?cached: its script was asked for once (${asked[entry[0]]})`);
    check(page.errors.length === 0, `?cached: no uncaught error (${page.errors.join("; ") || "none"})`);
  } finally {
    await page.close();
  }
}

/**
 * A CDN that damaged a script once, and let it be kept for a year: once it is repaired, the next start gets the
 * good one. Its channel may be kept as long.
 */
async function repaired() {
  for (const query of ["", "cached&"]) {
    const name = `a damaged file in the HTTP cache${query && " (?cached)"}`;
    for (const path in asked) if (path.startsWith("/damaged/")) delete asked[path];
    damaged = true;
    const page = await open(at("good", `?${query}cdn=${origin}/damaged/`), [OLD_ENGINE]);
    try {
      await page.go();
      await page.until(has("#update", "error BAD_FILE"), `${name}: it is refused`);
      damaged = false;
      const before = { ...asked };
      await page.go();
      await page.until(has("#update", "2.0.0 is ready"), `${name}: the start after the repair`);
      // Another page asks for /cached/ meanwhile.
      const more = Object.keys(asked).filter((p) => p.startsWith("/damaged/") && asked[p] !== before[p]);
      const times = more.map((p) => `${p.split("/").pop()} ${asked[p] - (before[p] || 0)}`).join(", ");
      const once = more.every((path) => asked[path] === (before[path] || 0) + 1);
      check(
        once && more.some((p) => p.endsWith(".js")) && more.some((p) => p.endsWith("production.json")),
        `${name}: the next start asks once for the script and the channel (${times})`,
      );
      await page.go();
      await page.until(shows(".hello .version", "v2.0.0"), `${name}: the repaired version`);
      check(true, `${name}: 2.0.0 runs`);
    } finally {
      await page.close();
    }
  }
}

/** The scripts a page ran, from here on: the address of each script tag, and of what was fetched as a script. */
const SCRIPTS = `(function () {
  window.ran = [];
  var add = Node.prototype.appendChild;
  Node.prototype.appendChild = function (n) {
    if (n && n.tagName === "SCRIPT") window.ran.push(n.src);
    return add.apply(this, arguments);
  };
})();`;

/** Presses More, and waits for the lazy part of `version`. */
async function more(page, version, name) {
  await page.evaluate(`document.querySelector(".hello .load-more").click()`);
  await page.until(has(".hello .more", `v${version} was loaded`), `${name}: the lazy part`);
}

/** hello in several plain scripts, and to one script and back. */
async function split() {
  const page = await open(at("split", `?cdn=${origin}/split2/`), [OLD_ENGINE, SCRIPTS]);
  try {
    const scripts = (n, kind) =>
      page.evaluate(`window.ran.length > ${n} && window.ran.every(function (s) { return /^${kind}:/.test(s); })`);
    await page.go();
    await page.until(shows(".hello .version", "v1.0.0"), "split: the built-in copy");
    await more(page, "1.0.0", "split, built in");
    await page.until(has("#update", "2.0.0 is ready"), "split: the download");
    check(await scripts(3, "(blob|file)"), "split: the built-in copy and its lazy part run");
    await page.go(at("split", `?cdn=${origin}/split3/`));
    await page.until(shows(".hello .version", "v2.0.0"), "split: the stored version");
    const before = await page.evaluate("window.ran.length");
    await more(page, "2.0.0", "split, stored");
    const lazy = (await page.evaluate("window.ran.length")) - before;
    check(await scripts(3, "blob"), "split: every script of the stored version is a blob: URL of a checked file");
    check(lazy >= 1, `split: the lazy part's script runs when it is asked for (${lazy})`);
    await page.until(has("#update", "3.0.0 is ready"), "split: the next version");
    const files = (v) => JSON.parse(readFileSync(join(work, `split${v}`, `versions/${v}.0.0.json`), "utf8")).files;
    const got = Object.keys(asked).filter((p) => p.startsWith("/split3/files/"));
    const old = files(2).map((f) => f.sha256);
    const fresh = files(3).filter((f) => old.indexOf(f.sha256) < 0);
    const libs = files(3).filter((f) => /\/libs-[^/]*\.js$/.test(f.path));
    check(
      libs.length === 1 && old.indexOf(libs[0].sha256) >= 0 && got.length === new Set(fresh.map((f) => f.sha256)).size,
      `split: an update of the app's code downloads ${got.length} of ${files(3).length} files, and not the libraries`,
    );
    await page.go(at("split", `?cdn=${origin}/splitone/`));
    await page.until(shows(".hello .version", "v3.0.0"), "split: 3.0.0");
    await page.until(has("#update", "4.0.0 is ready"), "split: a version in one script");
    await page.go(at("split", `?cdn=${origin}/none/`));
    await page.until(shows(".hello .version", "v4.0.0"), "split: 4.0.0");
    await more(page, "4.0.0", "one script");
    check(await scripts(0, "blob"), "split: a version in one script comes after one in several");
    check(page.errors.length === 0, `split: no uncaught error (${page.errors.join("; ") || "none"})`);
  } finally {
    await page.close();
  }
}

/** An app with a built-in copy in one script takes a version in several; ?cached, and a changed chunk. */
async function toSplit(name, query, bad) {
  const page = await open(at("good", `?${query}cdn=${origin}/split2${bad ? "-bad" : ""}/`), [OLD_ENGINE]);
  try {
    await page.go();
    if (bad) {
      await page.until(has("#update", "error BAD_FILE"), `${name}: it is refused`);
      await page.go();
      await page.until(shows(".hello .version", "v1.0.0"), `${name}: the built-in copy`);
      return check(await page.evaluate(has("#launch", "built-in")), `${name}: it is refused, 1.0.0 stays`);
    }
    await page.until(has("#update", "2.0.0 is ready"), `${name}: the download`);
    for (let i = 0; i < 2; i++) {
      await page.go();
      await page.until(shows(".hello .version", "v2.0.0"), `${name}: the stored version`);
      await page.until(shows("#ready", "yes"), `${name}: ready`);
      await more(page, "2.0.0", name);
    }
    check(page.errors.length === 0, `${name}: 2.0.0 and its lazy part run (${page.errors.join("; ") || "no error"})`);
  } finally {
    await page.close();
  }
}

/** A lazy part that throws, after the first screen. */
async function lazyFault() {
  const page = await open(at("split", `?cdn=${origin}/splitfault/`), [OLD_ENGINE]);
  try {
    await page.go();
    await page.until(has("#update", "2.6.0 is ready"), "a lazy part that throws: the download");
    for (let i = 0; i < 2; i++) {
      await page.go();
      // Its text is that of 2.0.0.
      await page.until(shows(".hello .version", "v2.0.0"), "a lazy part that throws: the version runs");
      await page.until(shows("#ready", "yes"), "a lazy part that throws: ready");
      await page.evaluate(`document.querySelector(".hello .load-more").click()`);
      await page.until(
        has(".hello .more-error", "More did not load: broken part"),
        "a lazy part that throws: the error",
      );
    }
    await page.evaluate(`document.querySelector(".hello button").click()`);
    await page.until(shows(".hello button", "Pressed 1 times"), "a lazy part that throws: the app goes on");
    check(
      await page.evaluate(has("#launch", "Running hello 2.6.0 (stored)")),
      "a lazy part that throws: the app shows the error and goes on, and the version stays at the next start",
    );
  } finally {
    await page.close();
  }
}

let origin;
const at = (name, query = "") => pathToFileURL(join(app, name, "index.html")).href + query;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  process.env.EXAMPLE_PRESET = "webos4";
  const keys = generateKeys();
  const vite = (example, outDir, env, define = {}) =>
    build({
      root: `${root}examples/${example}`,
      configFile: `${root}examples/${example}/vite.config.js`,
      base: "./",
      logLevel: "error",
      publicDir: false,
      define: {
        ...Object.fromEntries(Object.entries(env).map(([k, v]) => [`import.meta.env.${k}`, JSON.stringify(v)])),
        ...define,
      },
      build: { outDir, emptyOutDir: true },
    });
  // One after another: the federation plugin keeps its state in the process.
  for (const version of ["1.0.0", "2.0.0"]) await vite("hello", join(work, version), { VITE_HELLO_VERSION: version });
  await vite(
    "host",
    join(app, "good"),
    {
      VITE_WEBOS4: "1",
      VITE_HOT_UPDATE_URL: `${origin}/good/`,
      VITE_HELLO_MANIFEST: `${origin}/direct/mf-manifest.json`,
    },
    { __HOT_UPDATE_KEYS__: JSON.stringify({ check: keys.publicKey }) },
  );
  // Two more versions of hello, from the text of 2.0.0: a newer one, and one that throws.
  const copy = (version, change, from = "2.0.0", script = /^remoteEntry\.js$/) => {
    cpSync(join(work, from), join(work, version), { recursive: true });
    const name = readdirSync(join(work, version), { recursive: true })
      .map(String)
      .find((f) => script.test(f));
    const file = join(work, version, name);
    const text = readFileSync(file, "utf8");
    writeFileSync(file, change(text));
    if (readFileSync(file, "utf8") === text) throw new Error(`${version} is the same as ${from}.`);
  };
  copy("3.0.0", (text) => text.split("2.0.0").join("3.0.0"));
  copy("2.5.0", (text) => `throw new Error("broken");\n${text}`);
  cpSync(join(app, "good"), join(app, "newer"), { recursive: true });
  const sign = { privateKey: keys.privateKey, keyId: "check" };
  for (const [name, version] of [
    ["good", "1.0.0"],
    ["newer", "3.0.0"],
  ])
    buildRelease({
      dir: join(work, version),
      out: join(app, name, "builtin/hello"),
      version,
      channel: "builtin",
      ...sign,
    });
  const broken = join(work, "cdn-broken");
  buildRelease({ dir: join(work, "2.5.0"), out: broken, version: "2.5.0", channel: "production", ...sign });
  const { release } = buildRelease({
    dir: join(work, "2.0.0"),
    out: cdn,
    version: "2.0.0",
    channel: "production",
    ...sign,
  });
  // The same in several scripts.
  process.env.EXAMPLE_SPLIT = "1";
  for (const version of ["1.0.0", "2.0.0", "3.0.0"])
    await vite("hello", join(work, `${version}-split`), { VITE_HELLO_VERSION: version });
  copy("4.0.0", (text) => text.split("2.0.0").join("4.0.0"));
  copy("2.6.0", (t) => t.replace(`"use strict";`, `throw new Error("broken part");`), "2.0.0-split", /More-[^/]*\.js$/);
  cpSync(join(app, "good"), join(app, "split"), { recursive: true });
  rmSync(join(app, "split/builtin"), { recursive: true });
  const page = join(app, "split/index.html");
  const csp = `<meta http-equiv="Content-Security-Policy" content="script-src file: blob: 'unsafe-inline'">`;
  writeFileSync(page, readFileSync(page, "utf8").replace("<head>", `<head>${csp}`));
  for (const [dir, out, version, channel] of [
    ["1.0.0-split", join(app, "split/builtin/hello"), "1.0.0", "builtin"],
    ["2.0.0-split", join(work, "split2"), "2.0.0", "production"],
    ["2.6.0", join(work, "splitfault"), "2.6.0", "production"],
    ["3.0.0-split", join(work, "split3"), "3.0.0", "production"],
    ["4.0.0", join(work, "splitone"), "4.0.0", "production"],
  ]) {
    // Two of them with the names the build gave the files, the others by SHA-256.
    const readableNames = version === "2.0.0" || version === "3.0.0";
    const { release } = buildRelease({ dir: join(work, dir), out, version, channel, readableNames, ...sign });
    if (readableNames)
      check(
        release.files.every((f) => f.name),
        `${version}: the files have readable names`,
      );
    // A channel's number is the time.
    await sleep(5);
  }
  check(release.remoteType === "script" && release.globalName === "hello", "the release says it is a plain script");

  for (const dir of [join(work, "2.0.0"), join(work, "2.0.0-split"), join(app, "good")]) {
    const files = readdirSync(dir, { recursive: true }).map(String);
    for (const file of files.filter((f) => f.endsWith(".js") && !f.includes("builtin"))) {
      const code = readFileSync(join(dir, file), "utf8");
      let error;
      try {
        parse(code, { ecmaVersion: 2016, sourceType: "script" });
      } catch (e) {
        error = e.message;
      }
      check(!error, `${file} parses as an ES2016 script${error ? `: ${error}` : ""}`);
      const calls = APIS.filter(([re, what]) => re.test(code) && !POLYFILLED.test(what)).map(([, what]) => what);
      check(calls.length === 0, `${file} calls no built-in Chrome 53 lacks (${calls.join(", ") || "none"})`);
    }
  }
  await Promise.all([atStart(), noSubtle()]);
  await Promise.all([update("IndexedDB", false), update("no room in IndexedDB", true), tamper()]);
  await Promise.all([direct(), faults(), cached(), repaired()]);
  await Promise.all([
    split(),
    lazyFault(),
    toSplit("from one script to several", ""),
    toSplit("?cached, several scripts", "cached&"),
    toSplit("a changed chunk", "", true),
  ]);
} catch (error) {
  check(false, error.stack || String(error));
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
if (failures.length) {
  console.error(`webOS 4 check failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("webOS 4 check passed: the packaged host updates a mini app of plain scripts, one or several, from file:.");
