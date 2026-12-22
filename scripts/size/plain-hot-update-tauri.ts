// A desktop or phone app with hot updates of its whole web bundle (@js-stack/hot-update/tauri):
// it must hold nothing of the micro host side of hot-update (the mini app loader, IndexedDB) nor of
// another opt-in subpath (js-crypto, node).
import { createAppUpdate } from "@js-stack/hot-update/tauri";

const updates = createAppUpdate({
  url: "https://example.github.io/updates/",
  publicKeys: { k1: { kty: "EC", crv: "P-256", x: "x", y: "y" } },
});
updates.boot().then(() => {
  document.body.textContent = "app";
  return updates.markReady();
});
