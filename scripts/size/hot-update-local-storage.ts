// vs: plain-hot-update
// The store that goes on in localStorage where IndexedDB has no room (webOS 4).
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate } from "@js-stack/hot-update";
import { localStorageFallback } from "@js-stack/hot-update/local-storage";

const updates = createHotUpdate({
  app: "news",
  url: "https://cdn.example.com/news/",
  builtin: "./builtin/news/",
  publicKeys: { k1: { kty: "EC", crv: "P-256", x: "x", y: "y" } },
  shellVersion: "1.0.0",
  shared: () => host.shared(),
  store: localStorageFallback(),
});
const host = createMicroHost({
  apps: [{ name: "news", manifest: "hot-update:news" }],
  plugins: [updates.plugin],
  fallback: (error) => ({ mount: (el) => void ((el as HTMLElement).textContent = error.message) }),
});
host.mount("news", document.body).then(() => updates.markReady());
