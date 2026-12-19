// @vie-stack/native's root alone: whether the page runs in a tvs desktop or phone app, and the
// errors. It must hold none of the plugins' subpaths (photos, share, pick).
import { isNativeApp, isNativeError } from "@vie-stack/native";

document.body.dataset.native = String(isNativeApp());
addEventListener(
  "unhandledrejection",
  (e) => void (document.title = isNativeError(e.reason) ? e.reason.code : "error"),
);
