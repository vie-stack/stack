/**
 * What went wrong, as a stable string:
 *
 * - `NOT_NATIVE`: the page does not run in an app `tvs` built (a browser, a TV): check
 *   {@link isNativeApp} first, or offer something else there.
 * - `NOT_INCLUDED`: the app was built without this plugin: add it to `plugins` in tvs.config.ts.
 * - `UNSUPPORTED`: this platform has no such feature (the share sheet on a desktop).
 * - `CANCELLED`: the user closed the picker or the sheet without choosing.
 * - `DENIED`: the user (or the system) refused the permission it needs (the photo library).
 * - `BAD_INPUT`: an argument is wrong (no data, a file the app may not read).
 * - `FAILED`: the system call failed; the message says what it reported.
 */
export type NativeErrorCode =
  "NOT_NATIVE" | "NOT_INCLUDED" | "UNSUPPORTED" | "CANCELLED" | "DENIED" | "BAD_INPUT" | "FAILED";

const CODES: NativeErrorCode[] = [
  "NOT_NATIVE",
  "NOT_INCLUDED",
  "UNSUPPORTED",
  "CANCELLED",
  "DENIED",
  "BAD_INPUT",
  "FAILED",
];

/** An error of `@vie-stack/native`. `code` says what failed; the message says what to do. */
export class NativeError extends Error {
  // `declare`: set in the constructor, so the build emits no class field helpers.
  /** What failed. */
  declare readonly code: NativeErrorCode;
  /** The error that caused this one, when there is one. */
  declare readonly cause: unknown;

  constructor(code: NativeErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "NativeError";
    const self = this as { code: NativeErrorCode; cause: unknown };
    self.code = code;
    self.cause = cause;
  }
}

/** Whether `error` is a {@link NativeError}, with that code when one is given. */
export function isNativeError(error: unknown, code?: NativeErrorCode): error is NativeError {
  return error instanceof NativeError && (code === undefined || error.code === code);
}

/**
 * The error a plugin call rejected with, as a {@link NativeError}. The Rust and native sides start
 * their messages with a code (`DENIED: ...`); Tauri's own "plugin not found" means the app was built
 * without the plugin.
 */
export function toNativeError(error: unknown, feature: string): NativeError {
  if (error instanceof NativeError) return error;
  const text =
    typeof error === "string"
      ? error
      : error && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
  if (/plugin .* not found|not allowed|unknown command|not found/i.test(text) && !/^[A-Z_]+: /.test(text)) {
    return new NativeError(
      "NOT_INCLUDED",
      `The app was built without the ${feature} plugin (${text}): add "${feature}" to plugins in tvs.config.ts and build again.`,
      error,
    );
  }
  const m = /^([A-Z_]+): ([\s\S]*)$/.exec(text);
  if (m && (CODES as string[]).indexOf(m[1]) >= 0) return new NativeError(m[1] as NativeErrorCode, m[2], error);
  return new NativeError("FAILED", text, error);
}
