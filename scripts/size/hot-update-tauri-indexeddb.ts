// vs: plain-hot-update-tauri
// A desktop or phone app whose bundles fall back to IndexedDB when the app data folder cannot keep
// them, or that has no native side (@js-stack/hot-update/app-indexeddb, with the blob: loader).
import { createAppUpdate } from "@js-stack/hot-update/tauri";
import { appIndexedDb } from "@js-stack/hot-update/app-indexeddb";

const updates = createAppUpdate({
  url: "https://cdn.example.com/updates/",
  publicKeys: { k1: { kty: "EC", crv: "P-256", x: "x", y: "y" } },
  fallback: appIndexedDb({ app: "dev.example.app", version: "1.0.0" }),
});
updates.boot().then(() => {
  document.body.textContent = "app";
  return updates.markReady();
});
