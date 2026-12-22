import { fromBase64Url, utf8, type HotCrypto } from "./crypto";
import { HotUpdateError } from "./errors";
import {
  APP_MANIFEST_FORMAT,
  MANIFEST_FORMAT,
  type AppChannelRelease,
  type ChannelRelease,
  type PublicKeyJwk,
  type SignedManifest,
} from "./types";

/** What {@link verifyManifest} checks the payload against. */
export interface VerifyOptions {
  /** The public keys the app trusts, by key id. */
  publicKeys: Record<string, PublicKeyJwk>;
  /** The crypto to verify with. */
  crypto: HotCrypto;
  /** The mini app (or, for {@link verifyAppManifest}, the app identifier) the manifest must be for. */
  app: string;
  /** The channel the manifest must be for. Not checked when left out. */
  channel?: string;
}

/**
 * Parses a signed channel manifest (the text of `<channel>.json`), checks its signature with one
 * of `publicKeys`, and returns the release in it. Throws a {@link HotUpdateError}:
 * `BAD_MANIFEST` (not JSON, unknown format, missing fields, another app or channel),
 * `BAD_SIGNATURE` (unknown key or a signature that does not match).
 */
export async function verifyManifest(text: string, options: VerifyOptions): Promise<ChannelRelease> {
  const { app } = options;
  const payload = await openSigned(text, options, MANIFEST_FORMAT, `mini app "${app}"`);
  const release = checkRelease(payload, app);
  checkChannel(release.channel, options, `mini app "${app}"`);
  return release;
}

/**
 * Parses a signed channel manifest of a whole app's web bundle (made by `hot-update build-app` or
 * `tvs release`), checks its signature with one of `publicKeys`, and returns the bundle in it.
 * Throws a {@link HotUpdateError} with `BAD_MANIFEST` or `BAD_SIGNATURE`, as
 * {@link verifyManifest} does.
 */
export async function verifyAppManifest(text: string, options: VerifyOptions): Promise<AppChannelRelease> {
  const what = `app "${options.app}"`;
  const release = checkAppRelease(await openSigned(text, options, APP_MANIFEST_FORMAT, what), options.app);
  checkChannel(release.channel, options, what);
  return release;
}

function checkChannel(channel: string, options: VerifyOptions, what: string): void {
  if (options.channel !== undefined && channel !== options.channel) {
    throw new HotUpdateError(
      "BAD_MANIFEST",
      `The manifest fetched for channel "${options.channel}" of ${what} is for channel "${channel}".`,
      options.app,
    );
  }
}

/** Parses the envelope, checks its format and signature, and returns the parsed payload. */
async function openSigned(text: string, options: VerifyOptions, format: string, what: string): Promise<unknown> {
  const { app } = options;
  let signed: SignedManifest;
  try {
    signed = JSON.parse(text);
  } catch (error) {
    throw new HotUpdateError("BAD_MANIFEST", `The manifest of ${what} is not JSON.`, app, error);
  }
  if (!signed || signed.format !== format) {
    const got = signed && signed.format;
    throw new HotUpdateError(
      "BAD_MANIFEST",
      `The manifest of ${what} has format ${JSON.stringify(got)}; this client reads "${format}". ` +
        `Build it with the CLI of the same @js-stack/hot-update version.`,
      app,
    );
  }
  if (typeof signed.payload !== "string" || typeof signed.signature !== "string") {
    throw new HotUpdateError("BAD_MANIFEST", `The manifest of ${what} has no payload or signature.`, app);
  }
  const key = Object.prototype.hasOwnProperty.call(options.publicKeys, signed.keyId)
    ? options.publicKeys[signed.keyId]
    : undefined;
  if (!key) {
    throw new HotUpdateError(
      "BAD_SIGNATURE",
      `The manifest of ${what} is signed with key "${signed.keyId}", which this app does not trust ` +
        `(it knows: ${Object.keys(options.publicKeys).join(", ") || "none"}).`,
      app,
    );
  }
  let signature: Uint8Array;
  try {
    signature = fromBase64Url(signed.signature);
  } catch {
    throw new HotUpdateError("BAD_SIGNATURE", `The signature of ${what}'s manifest is not base64url.`, app);
  }
  const ok = signature.length === 64 && (await options.crypto.verify(key, signature, utf8(signed.payload)));
  if (!ok) {
    throw new HotUpdateError(
      "BAD_SIGNATURE",
      `The signature of ${what}'s manifest does not match its content (key "${signed.keyId}").`,
      app,
    );
  }
  try {
    return JSON.parse(signed.payload);
  } catch (error) {
    throw new HotUpdateError("BAD_MANIFEST", `The payload of ${what}'s manifest is not JSON.`, app, error);
  }
}

const PATH = /^(?!\/)(?!.*(^|\/)\.\.?(\/|$))[^\\?#]+$/;

/** Checks the shape of a signed payload (after the signature): fields, types, paths and hashes. */
function checkRelease(value: unknown, app: string): ChannelRelease {
  const r = value as ChannelRelease;
  const bad = (what: string) =>
    new HotUpdateError("BAD_MANIFEST", `The manifest of mini app "${app}" is not valid: ${what}.`, app);
  if (!r || typeof r !== "object") throw bad("the payload is not an object");
  if (r.app !== app) throw bad(`it is for mini app "${r.app}"`);
  for (const k of ["version", "channel", "entry", "remoteEntry"] as const)
    if (typeof r[k] !== "string" || !r[k]) throw bad(`"${k}" is missing`);
  if (typeof r.seq !== "number") throw bad(`"seq" is missing`);
  if (typeof r.rollout !== "number" || r.rollout < 0 || r.rollout > 100) throw bad(`"rollout" is not 0 to 100`);
  if (typeof r.killSwitch !== "boolean") throw bad(`"killSwitch" is missing`);
  if (!Array.isArray(r.shared)) throw bad(`"shared" is missing`);
  if (!Array.isArray(r.files) || r.files.length === 0) throw bad(`"files" is empty`);
  const paths: Record<string, true> = {};
  for (const f of r.files) {
    if (!f || typeof f.path !== "string" || !PATH.test(f.path))
      throw bad(`a file has the path ${JSON.stringify(f && f.path)}`);
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) throw bad(`"${f.path}" has no SHA-256`);
    if (typeof f.size !== "number" || f.size < 0) throw bad(`"${f.path}" has no size`);
    paths[f.path] = true;
  }
  if (!paths[r.entry]) throw bad(`the entry "${r.entry}" is not one of its files`);
  if (!paths[r.remoteEntry]) throw bad(`the remote entry "${r.remoteEntry}" is not one of its files`);
  for (const f of r.files)
    for (const link of f.links || [])
      if ((link[0] === "s" || link[0] === "d" || link[0] === "c") && !paths[link[3]])
        throw bad(`"${f.path}" points at "${link[3]}", which is not one of its files`);
  return r;
}

/** Checks the shape of a signed app bundle payload: fields, types, paths and hashes. */
function checkAppRelease(value: unknown, app: string): AppChannelRelease {
  const r = value as AppChannelRelease;
  const bad = (what: string) =>
    new HotUpdateError("BAD_MANIFEST", `The manifest of app "${app}" is not valid: ${what}.`, app);
  if (!r || typeof r !== "object") throw bad("the payload is not an object");
  if (r.kind !== "app") throw bad(`it is not an app bundle (kind ${JSON.stringify(r.kind)})`);
  if (r.app !== app) throw bad(`it is for app "${r.app}"`);
  for (const k of ["version", "channel", "entry"] as const)
    if (typeof r[k] !== "string" || !r[k]) throw bad(`"${k}" is missing`);
  if (!VERSION.test(r.version)) throw bad(`the version "${r.version}" is not letters, digits, . _ + -`);
  if (r.minShell !== undefined && typeof r.minShell !== "string") throw bad(`"minShell" is not a string`);
  if (typeof r.seq !== "number") throw bad(`"seq" is missing`);
  if (typeof r.rollout !== "number" || r.rollout < 0 || r.rollout > 100) throw bad(`"rollout" is not 0 to 100`);
  if (typeof r.killSwitch !== "boolean") throw bad(`"killSwitch" is missing`);
  if (!Array.isArray(r.files) || r.files.length === 0) throw bad(`"files" is empty`);
  let entry = false;
  for (const f of r.files) {
    if (!f || typeof f.path !== "string" || !PATH.test(f.path) || /(^|\/)\/|\/$|:/.test(f.path))
      throw bad(`a file has the path ${JSON.stringify(f && f.path)}`);
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) throw bad(`"${f.path}" has no SHA-256`);
    if (typeof f.size !== "number" || f.size < 0) throw bad(`"${f.path}" has no size`);
    if (f.path === r.entry) entry = true;
  }
  if (!entry) throw bad(`the entry "${r.entry}" is not one of its files`);
  return r;
}

const VERSION = /^(?!\.\.?$)[A-Za-z0-9._+-]{1,64}$/;

/** The file name a release file has on the CDN, under `files/`: its SHA-256 and the extension of its path. */
export function storedName(file: { path: string; sha256: string }): string {
  const m = /\.[A-Za-z0-9]{1,8}$/.exec(file.path);
  return file.sha256 + (m ? m[0].toLowerCase() : "");
}
