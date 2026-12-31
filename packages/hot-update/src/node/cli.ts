import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { webCrypto } from "../crypto";
import { storedName, verifyAppManifest, verifyManifest } from "../manifest";
import { filesFolder } from "../signed";
import { APP_MANIFEST_FORMAT, SCRIPT_MANIFEST_FORMAT, type PublicKeyJwk } from "../types";
import {
  buildAppRelease,
  buildRelease,
  contentSecurityPolicy,
  loadPrivateKey,
  publicKeyOf,
  publishChannel,
  writeKeys,
} from "./release";
import { createHash } from "node:crypto";

/** The CLI's help text. */
export const USAGE = `hot-update: build, sign and check releases of a mini app or an app's web bundle for @js-stack/hot-update.

  hot-update keygen --out <dir> [--key-id <id>]
      Writes a new ECDSA P-256 key pair: <id>.private.pem (keep it secret, never commit it)
      and <id>.public.json (put its jwk in the app's publicKeys). --key-id defaults to "default".

  hot-update build --dir <built mini app> --out <release folder> --version <version>
                   [--channel <name>] [--rollout <0-100>] [--kill-switch] [--min-shell <version>]
                   [--app <name>] [--files-dir <name>] [--readable-names] [--channel-in-files]
                   [--key-id <id>] [--key-file <file>]
      Hashes the built mini app, finds the links of its JavaScript and CSS, and writes
      <out>/files/<sha256>.<ext> and <out>/versions/<version>.json. With --channel it also signs
      <out>/<channel>.json. Upload <out> to any static host (keep the old files/).
      --files-dir names that folder of files (default "files"): the filesDir of createHotUpdate.
      --readable-names names the files as the build did (hls-3aY0_cgp.js), with a short hash where
      it put none (remoteEntry-1f0c2a9b.js). Installed apps need a version that reads such names.
      --channel-in-files writes <channel>.json into the folder of files (also of publish, verify).

  hot-update build-app --dir <web build> --out <release folder> --version <version> --app <app id>
                       [--entry <page>] [--min-shell <native version>] [--channel <name>]
                       [--rollout <0-100>] [--kill-switch] [--key-id <id>] [--key-file <file>]
      The same release folder for a whole app's web bundle (@js-stack/hot-update/tauri, the
      desktop and phone apps): every file of --dir (no source maps, no dot files), the page
      --entry (default index.html), the lowest native app version --min-shell.

  hot-update public-key [--key-id <id>] [--key-file <file>]
      Prints the publicKeys entry of the private key ({ "<id>": { kty, crv, x, y } }), so a build
      can take the public key from the same secret that signs.

  hot-update publish --out <release folder> --channel <name> --version <version>
                     [--rollout <0-100>] [--kill-switch] [--key-id <id>] [--key-file <file>]
                     [--files-dir <name>] [--channel-in-files]
      Signs a built version for a channel again: promote it, change its rollout, turn the
      kill switch on (--kill-switch) or off (without it), or point the channel back at an older
      version (a rollback; the manifest gets a higher seq, so devices take it).

  hot-update csp --cdn <origin> [--html <built index.html>] [--cached-scripts]
      Prints the Content-Security-Policy the store package needs: the CDN in connect-src, blob:
      for scripts, styles, images, fonts and media (the verified files run from blob: URLs), and
      a hash for each inline script of --html (the shell's index.html: the legacy polyfills).

  hot-update verify --out <release folder> --channel <name> --public-key <file>
                    [--files-dir <name>] [--channel-in-files]
      Checks the channel's signature with a public key file (from keygen) and every file's
      SHA-256 and size. Exits with 1 when something does not match.

The private key comes from HOT_UPDATE_PRIVATE_KEY (the PEM, or its base64), else --key-file,
else HOT_UPDATE_PRIVATE_KEY_FILE. The key id comes from --key-id, else HOT_UPDATE_KEY_ID, else
"default".`;

/** Runs the CLI with its arguments (without `node` and the script). Resolves with the exit code. */
export async function main(argv: string[], log = console.log, error = console.error): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    log(USAGE);
    return command ? 0 : 1;
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      out: { type: "string" },
      "files-dir": { type: "string" },
      "readable-names": { type: "boolean" },
      "channel-in-files": { type: "boolean" },
      dir: { type: "string" },
      version: { type: "string" },
      channel: { type: "string" },
      rollout: { type: "string" },
      "kill-switch": { type: "boolean" },
      "min-shell": { type: "string" },
      app: { type: "string" },
      entry: { type: "string" },
      "key-id": { type: "string" },
      "key-file": { type: "string" },
      "public-key": { type: "string" },
      cdn: { type: "string" },
      html: { type: "string" },
      "cached-scripts": { type: "boolean" },
    },
    strict: true,
  });
  const required = (name: keyof typeof values): string => {
    const v = values[name];
    if (typeof v !== "string" || !v) throw new Error(`${command} needs --${name}. Run hot-update --help.`);
    return v;
  };
  const filesDir = values["files-dir"];
  const channelInFiles = values["channel-in-files"];
  for (const [name, commands] of [
    ["files-dir", channelInFiles ? ["build", "verify", "publish"] : ["build", "verify"]],
    ["channel-in-files", ["build", "verify", "publish"]],
    ["readable-names", ["build"]],
  ] as const)
    if (values[name] !== undefined && (commands as readonly string[]).indexOf(command) < 0)
      throw new Error(`--${name} is for ${commands.join(" and ")}, not ${command}.`);
  const folder = filesFolder(filesDir);
  const keyId = values["key-id"] || process.env.HOT_UPDATE_KEY_ID || "default";
  const rollout = values.rollout === undefined ? undefined : Number(values.rollout);

  if (command === "keygen") {
    const { privateFile, publicFile, publicKey } = writeKeys(required("out"), keyId);
    log(`Private key: ${privateFile} (mode 600; keep it out of git and give it to the release job as a secret)`);
    log(`Public key:  ${publicFile}`);
    log(`publicKeys: { ${JSON.stringify(keyId)}: ${JSON.stringify(publicKey)} }`);
    return 0;
  }
  if (command === "build") {
    const channel = values.channel;
    const built = buildRelease({
      dir: required("dir"),
      out: required("out"),
      version: required("version"),
      app: values.app,
      filesDir,
      readableNames: values["readable-names"],
      channelInFiles,
      minShell: values["min-shell"],
      channel,
      rollout,
      killSwitch: values["kill-switch"],
      privateKey: channel ? loadPrivateKey(values["key-file"]) : undefined,
      keyId,
    });
    for (const w of built.warnings) error(`warning: ${w}`);
    const r = built.release;
    const bytes = r.files.reduce((n, f) => n + f.size, 0);
    log(
      `Built ${r.app} ${r.version}: ${r.files.length} files, ${bytes} bytes (${built.written.length} new in ${folder}).`,
    );
    if (built.signed) log(`Signed ${channel}.json with key "${keyId}".`);
    return 0;
  }
  if (command === "build-app") {
    const channel = values.channel;
    const built = buildAppRelease({
      dir: required("dir"),
      out: required("out"),
      version: required("version"),
      app: required("app"),
      entry: values.entry,
      minShell: values["min-shell"],
      channel,
      rollout,
      killSwitch: values["kill-switch"],
      privateKey: channel ? loadPrivateKey(values["key-file"]) : undefined,
      keyId,
    });
    const r = built.release;
    const bytes = r.files.reduce((n, f) => n + f.size, 0);
    log(
      `Built ${r.app} ${r.version}: ${r.files.length} files, ${bytes} bytes (${built.written.length} new in files/).`,
    );
    for (const w of built.warnings) log(`warning: ${w}`);
    if (built.warnings.length)
      log("This bundle cannot run from IndexedDB (./app-indexeddb); the app data folder works.");
    if (built.signed) log(`Signed ${channel}.json with key "${keyId}".`);
    return 0;
  }
  if (command === "public-key") {
    log(JSON.stringify({ [keyId]: publicKeyOf(loadPrivateKey(values["key-file"])) }));
    return 0;
  }
  if (command === "publish") {
    const channel = required("channel");
    publishChannel({
      out: required("out"),
      filesDir,
      channelInFiles,
      channel,
      version: required("version"),
      rollout,
      killSwitch: values["kill-switch"],
      privateKey: loadPrivateKey(values["key-file"]),
      keyId,
    });
    const state = values["kill-switch"] ? "kill switch ON" : `rollout ${rollout === undefined ? 100 : rollout}%`;
    log(`Signed ${channel}.json: ${values.version}, ${state}, key "${keyId}".`);
    return 0;
  }
  if (command === "csp") {
    const html = values.html ? readFileSync(values.html, "utf8") : undefined;
    log(contentSecurityPolicy(required("cdn"), html, !!values["cached-scripts"]));
    return 0;
  }
  if (command === "verify") {
    const out = required("out");
    const channel = required("channel");
    const keyFile = JSON.parse(readFileSync(required("public-key"), "utf8")) as { keyId: string; jwk: PublicKeyJwk };
    const text = readFileSync(join(out, channelInFiles ? folder : "", `${channel}.json`), "utf8");
    const envelope = JSON.parse(text);
    const app = JSON.parse(envelope.payload).app;
    const crypto = webCrypto();
    if (!crypto) throw new Error("This Node has no crypto.subtle.");
    const verify = envelope.format === APP_MANIFEST_FORMAT ? verifyAppManifest : verifyManifest;
    // A mini app's release is of ES modules or a plain script.
    const format = envelope.format === SCRIPT_MANIFEST_FORMAT ? SCRIPT_MANIFEST_FORMAT : undefined;
    const release = await verify(text, { publicKeys: { [keyFile.keyId]: keyFile.jwk }, crypto, app, channel, format });
    const problems: string[] = [];
    for (const f of release.files) {
      const path = join(out, folder, storedName(f));
      if (!existsSync(path)) {
        problems.push(`missing ${folder}${storedName(f)} (${f.path})`);
        continue;
      }
      const data = readFileSync(path);
      if (data.length !== f.size || createHash("sha256").update(data).digest("hex") !== f.sha256) {
        problems.push(`${folder}${storedName(f)} (${f.path}) does not match the manifest`);
      }
    }
    if (problems.length) {
      error(`${channel}.json is signed, but:\n  ${problems.join("\n  ")}`);
      return 1;
    }
    const state = release.killSwitch ? "kill switch ON" : `rollout ${release.rollout}%`;
    log(`${channel}.json OK: ${release.app} ${release.version}, ${state}, ${release.files.length} files verified.`);
    return 0;
  }
  error(`Unknown command "${command}".\n\n${USAGE}`);
  return 1;
}
