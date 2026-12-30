/**
 * What went wrong, as a stable string an app can branch on:
 *
 * - `BAD_MANIFEST`: a channel manifest is not valid JSON, has an unknown `format`, misses a field,
 *   or is for another mini app or channel.
 * - `BAD_SIGNATURE`: the signature does not match the payload, or the key that signed it is not
 *   one of `publicKeys`.
 * - `STALE`: the manifest is older (lower `seq`) than one the device already accepted.
 * - `BAD_FILE`: a file's size or SHA-256 differs from the manifest.
 * - `DOWNLOAD_FAILED`: the manifest or a file could not be fetched.
 * - `NO_CRYPTO`: the engine has no `crypto.subtle` and no fallback was given
 *   (`@js-stack/hot-update/js-crypto`), or the fallback cannot run (no `BigInt`).
 * - `STORE_FAILED`: the store failed (IndexedDB not available, full, or the database is broken), or
 *   a bundle is too large for it.
 * - `LOAD_FAILED`: the files of a version could not be turned into modules (a file is missing, or
 *   the release has a static import cycle).
 * - `UNVERIFIED_LOAD`: something asked the federation runtime for a file of the release by URL
 *   instead of through the verified modules (a classic script or a preload).
 */
export type HotUpdateErrorCode =
  | "BAD_MANIFEST"
  | "BAD_SIGNATURE"
  | "STALE"
  | "BAD_FILE"
  | "DOWNLOAD_FAILED"
  | "NO_CRYPTO"
  | "STORE_FAILED"
  | "LOAD_FAILED"
  | "UNVERIFIED_LOAD";

/** An error of @js-stack/hot-update. `code` says what failed, `app` which mini app, `cause` the original error. */
export class HotUpdateError extends Error {
  // `declare`: set in the constructor, so the build emits no class field helpers.
  /** What failed. */
  declare readonly code: HotUpdateErrorCode;
  /** The mini app's name. */
  declare readonly app: string | undefined;
  /** The error that caused this one, when there is one. */
  declare readonly cause: unknown;

  constructor(code: HotUpdateErrorCode, message: string, app?: string, cause?: unknown) {
    super(message);
    this.name = "HotUpdateError";
    const self = this as { code: HotUpdateErrorCode; app: string | undefined; cause: unknown };
    self.code = code;
    self.app = app;
    self.cause = cause;
  }
}
