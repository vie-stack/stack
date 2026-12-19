/**
 * What went wrong, as a stable string:
 *
 * - `BAD_ARGS`: an unknown command, platform or option.
 * - `CONFIG_NOT_FOUND`: no `tvs.config.{ts,mts,js,mjs}` in the folder (or the `--config` file is missing).
 * - `BAD_CONFIG`: the config could not be loaded, or a field is missing or malformed.
 * - `TOOL_MISSING`: an SDK tool (`tizen`, `sdb`, `ares-*`, `ns`, `xcrun`, `cargo`, `tauri`) was not found.
 * - `TOOL_FAILED`: an SDK tool or the web build exited with an error.
 * - `NOT_BUILT`: there is no package or web build to use: run `tvs build` first.
 * - `NO_DEVICE`: no device, or more than one and no `--device`.
 * - `UNSUPPORTED`: the platform cannot do this (such as `tvs install tvos`), or not on this OS (a Windows app on a Mac).
 */
export type TvsErrorCode =
  | "BAD_ARGS"
  | "CONFIG_NOT_FOUND"
  | "BAD_CONFIG"
  | "TOOL_MISSING"
  | "TOOL_FAILED"
  | "NOT_BUILT"
  | "NO_DEVICE"
  | "UNSUPPORTED";

/** An error of `tvs`. `code` says what failed; the message says what to do. */
export class TvsError extends Error {
  // `declare`: set in the constructor, so the build emits no class field helpers.
  /** What failed. */
  declare readonly code: TvsErrorCode;
  /** The error that caused this one, when there is one. */
  declare readonly cause: unknown;

  constructor(code: TvsErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "TvsError";
    const self = this as { code: TvsErrorCode; cause: unknown };
    self.code = code;
    self.cause = cause;
  }
}

/** Whether `error` is a {@link TvsError}, with that code when one is given. */
export function isTvsError(error: unknown, code?: TvsErrorCode): error is TvsError {
  return error instanceof TvsError && (code === undefined || error.code === code);
}
