// @js-stack/debug: records what happened in an app, so that a bug can be read instead of asked about.
// The report (`@js-stack/debug/report`), copying, downloading and sending (`@js-stack/debug/export`), the
// on-screen buttons (`@js-stack/debug/overlay`) and the receiver (`@js-stack/debug/node`, Node only) are
// opt-in subpaths: this entry never imports them.
export { createRecorder } from "./recorder";
export { DebugError, isDebugError } from "./errors";
export type { DebugErrorCode } from "./errors";
export type * from "./types";
