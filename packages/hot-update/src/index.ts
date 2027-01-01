// @js-stack/hot-update: updates of a TV app's mini apps without a store release, as a plugin of the
// @js-stack/micro host. Optional parts are subpaths: `@js-stack/hot-update/js-crypto` (SHA-256 and
// ECDSA P-256 in JavaScript, for engines without crypto.subtle), `@js-stack/hot-update/at-start` (an
// update taken during the start, with a time limit), `@js-stack/hot-update/script` (mini
// apps built as plain scripts, for engines without import()), `@js-stack/hot-update/cached-script` (the
// same, their compiled code kept by the engine), `@js-stack/hot-update/builtin` (`goBackToBuiltin`: back
// to the built-in version), `@js-stack/hot-update/local-storage` (a
// store that goes on in localStorage where IndexedDB has no room), `@js-stack/hot-update/tauri` (the
// whole web bundle of a desktop or phone app built by tvs) and `@js-stack/hot-update/node`
// (building and signing releases, the `hot-update` CLI; Node only).
export { createHotUpdate, readUrl } from "./hot-update";
export type { HotUpdate, HotUpdateOptions, HotUpdateStatus, Launch } from "./hot-update";
export { webCrypto } from "./crypto";
export type { HotCrypto } from "./crypto";
export { HotUpdateError } from "./errors";
export type { HotUpdateErrorCode } from "./errors";
export { verifyAppManifest, verifyManifest, storedName } from "./manifest";
export type { VerifyOptions } from "./manifest";
export { inRollout, rolloutBucket } from "./rollout";
export { decideLaunch, initialState, needsStoreUpdate } from "./select";
export type { AppState, LaunchDecision, RollbackReason, ShellInfo, StoreUpdateReason } from "./select";
export { indexedDbStore } from "./store";
export type { HotStore, IndexedDbStoreOptions, StoredRelease } from "./store";
export { createModules, loadOrder, rewrite, REGISTRY } from "./loader";
export type { ModuleEnv, Registry, ReleaseModules } from "./loader";
export { APP_MANIFEST_FORMAT, MANIFEST_FORMAT, SCRIPT_MANIFEST_FORMAT } from "./types";
export type {
  AppChannelRelease,
  AppRelease,
  ChannelRelease,
  Link,
  PublicKeyJwk,
  Release,
  ReleaseFile,
  SignedManifest,
} from "./types";
