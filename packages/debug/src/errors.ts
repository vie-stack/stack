/**
 * What went wrong, as a stable string an app can branch on:
 *
 * - `UNSUPPORTED`: this browser or device cannot do it (no clipboard, no share sheet).
 * - `BAD_ADDRESS`: the receiver's address is missing or not an http(s) address.
 * - `NETWORK`: the receiver could not be reached, or did not answer in time.
 * - `NEEDS_CODE`: the receiver wants the code it printed.
 * - `BAD_CODE`: the code is wrong or was used already.
 * - `TOO_LARGE`: the recording is larger than the receiver takes.
 * - `REFUSED`: the receiver answered with another error; the message says which.
 * - `BAD_RECORDING`: the JSON is not a recording this version can read.
 */
export type DebugErrorCode =
  "UNSUPPORTED" | "BAD_ADDRESS" | "NETWORK" | "NEEDS_CODE" | "BAD_CODE" | "TOO_LARGE" | "REFUSED" | "BAD_RECORDING";

/** An error of @js-stack/debug. The recorder itself never throws one: only exports do. */
export class DebugError extends Error {
  // `declare`: set in the constructor, so the build emits no class field helpers.
  /** What failed. */
  declare readonly code: DebugErrorCode;

  constructor(code: DebugErrorCode, message: string) {
    super(message);
    this.name = "DebugError";
    (this as { code: DebugErrorCode }).code = code;
  }
}

/** Whether `error` is a {@link DebugError}, optionally with one code. */
export function isDebugError(error: unknown, code?: DebugErrorCode): error is DebugError {
  return error instanceof DebugError && (!code || error.code === code);
}
