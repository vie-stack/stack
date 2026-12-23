// @vie-stack/native: native features for the desktop and phone apps tvs builds (Tauri 2). Each one
// is an opt-in subpath (@vie-stack/native/photos, /share, /pick, /open, /notifications) with a Rust plugin that tvs builds
// into the app only when tvs.config.ts lists it in plugins: this entry never imports them.
export { NativeError, isNativeError } from "./errors";
export type { NativeErrorCode } from "./errors";
export { isNativeApp } from "./invoke";
