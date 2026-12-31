// The signed envelope both kinds of manifest share (mini apps and an app's whole web bundle), with
// no import of @js-stack/micro, so `./tauri` needs none.
import { fromBase64Url, utf8, type HotCrypto } from "./crypto";
import { HotUpdateError } from "./errors";
import type { PublicKeyJwk, SignedManifest } from "./signed-types";

/** Reads a URL's bytes. `fresh`: what a cache has of it will not do, the server must answer. */
export type ReadUrl = (url: string, fresh?: boolean) => Promise<Uint8Array>;

/** Whether `fetch` has no `cache` option here (Chromium before 64): it takes what the HTTP cache has, whatever is asked. */
export function ignoresCacheOption(): boolean {
  return typeof Request === "function" && !("cache" in Request.prototype);
}

/** `url` with a query no cache has seen. */
export function freshUrl(url: string): string {
  return url + (url.indexOf("?") < 0 ? "?" : "&") + "fresh=" + Math.random().toString(36).slice(2);
}

/**
 * Reads a file of a release and checks it (`check` throws a `HotUpdateError`). One that is refused or does not
 * come is asked for once more, `fresh`: a cache may keep a damaged answer for as long as the good one, and a
 * file's name never changes. Throws what the check said, when it said something.
 */
export async function readChecked(
  read: ReadUrl,
  url: string,
  check: (data: Uint8Array) => Promise<void>,
): Promise<Uint8Array> {
  const attempt = async (fresh?: boolean) => {
    const data = await read(url, fresh);
    await check(data);
    return data;
  };
  try {
    return await attempt();
  } catch (first) {
    return attempt(true).catch((error) => {
      throw first instanceof HotUpdateError ? first : error;
    });
  }
}

/** What `verifyManifest` and `verifyAppManifest` check the payload against. */
export interface VerifyOptions {
  /** The public keys the app trusts, by key id. */
  publicKeys: Record<string, PublicKeyJwk>;
  /** The crypto to verify with. */
  crypto: HotCrypto;
  /** The mini app (or, for {@link verifyAppManifest}, the app identifier) the manifest must be for. */
  app: string;
  /** The channel the manifest must be for. Not checked when left out. */
  channel?: string;
  /** The `format` a mini app's manifest must have. Default `MANIFEST_FORMAT`. */
  format?: string;
}

/** Throws `BAD_MANIFEST` when the manifest is for another channel than the one asked for. */
export function checkChannel(channel: string, options: VerifyOptions, what: string): void {
  if (options.channel !== undefined && channel !== options.channel) {
    throw new HotUpdateError(
      "BAD_MANIFEST",
      `The manifest fetched for channel "${options.channel}" of ${what} is for channel "${channel}".`,
      options.app,
    );
  }
}

/** Parses the envelope, checks its format and signature, and returns the parsed payload. */
export async function openSigned(text: string, options: VerifyOptions, format: string, what: string): Promise<unknown> {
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
  return JSON.parse(signed.payload);
}

/** A safe relative path of a release file: no leading `/`, no `.` or `..` part, no backslash, `?` or `#`. */
export const PATH = /^(?!\/)(?!.*(^|\/)\.\.?(\/|$))[^\\?#]+$/;

/** The folder of a release's files, with its `/`. Throws when `name` (default `"files"`) is not a plain folder name. */
export function filesFolder(name = "files"): string {
  if (!/^(?!\.\.?$)[\w.-]+$/.test(name)) throw new Error(`filesDir "${name}" is not a plain folder name.`);
  return name + "/";
}

/** The file name a release file has on the CDN, under `files/`: its SHA-256 and the extension of its path. */
export function storedName(file: { path: string; sha256: string }): string {
  const m = /\.[A-Za-z0-9]{1,8}$/.exec(file.path);
  return file.sha256 + (m ? m[0].toLowerCase() : "");
}
