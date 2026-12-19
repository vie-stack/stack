// Publishes the hello mini app for the example host's hot updates, as a release job would:
//
// 1. A signing key in .keys/ (made once; .keys/ is git-ignored, like any private key must be).
// 2. hello built four times (base "./", no module preload, one CSS file: the build hot-update
//    releases need), as versions 1.0.0, 2.0.0, 2.1.0 and 3.0.0. 3.0.0 is "broken": it never
//    reports ready.
// 3. The built-in copy, in the store package: 1.0.0 in public/builtin/hello/ (channel "builtin").
// 4. The CDN folder, cdn/hello/, served on http://localhost:5182 by vite.config.js:
//    production -> 2.0.0, beta -> 3.0.0 (never ready: rolls back), next -> 2.1.0 (needs shell
//    9.0.0: "needs store update"), kill -> 2.0.0 with the kill switch on.
//
// Run by `build` and `dev` of this package (after @js-stack/micro, @js-stack/hot-update and hello
// are built). Both output folders are git-ignored.
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { buildRelease, loadPrivateKey, publishChannel, writeKeys } from "@js-stack/hot-update/node";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const hello = here("../../hello/");
const keys = here("../.keys/");
const builds = here("../.releases/");
const builtin = here("../public/builtin/hello/");
const cdn = here("../cdn/hello/");
const KEY_ID = "example";

if (!existsSync(`${keys}${KEY_ID}.private.pem`)) writeKeys(keys, KEY_ID);
const privateKey = loadPrivateKey(`${keys}${KEY_ID}.private.pem`, {});

const VERSIONS = [{ version: "1.0.0" }, { version: "2.0.0" }, { version: "2.1.0" }, { version: "3.0.0", broken: true }];

rmSync(builtin, { recursive: true, force: true });
rmSync(cdn, { recursive: true, force: true });
for (const v of VERSIONS) {
  const outDir = `${builds}${v.version}`;
  process.env.VITE_HELLO_VERSION = v.version;
  process.env.VITE_HELLO_BROKEN = v.broken ? "1" : "";
  await build({
    root: hello,
    configFile: `${hello}vite.config.js`,
    base: "./",
    logLevel: "warn",
    build: { outDir, emptyOutDir: true, modulePreload: false, cssCodeSplit: false },
  });
  const quiet = { privateKey, keyId: KEY_ID };
  if (v.version === "1.0.0")
    buildRelease({ dir: outDir, out: builtin, version: v.version, channel: "builtin", ...quiet });
  buildRelease({ dir: outDir, out: cdn, version: v.version, minShell: v.version === "2.1.0" ? "9.0.0" : undefined });
}
delete process.env.VITE_HELLO_VERSION;
delete process.env.VITE_HELLO_BROKEN;

const sign = { out: cdn, privateKey, keyId: KEY_ID };
publishChannel({ ...sign, channel: "production", version: "2.0.0" });
publishChannel({ ...sign, channel: "beta", version: "3.0.0" });
publishChannel({ ...sign, channel: "next", version: "2.1.0" });
publishChannel({ ...sign, channel: "kill", version: "2.0.0", killSwitch: true });
console.log(
  "hello released: built-in 1.0.0; CDN production 2.0.0, beta 3.0.0 (never ready), next 2.1.0 (shell 9), kill",
);
