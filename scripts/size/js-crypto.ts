// vs: plain-hot-update
// The JavaScript crypto fallback (SHA-256, ECDSA P-256) on top of the plain hot-update host.
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate, webCrypto } from "@js-stack/hot-update";
import { jsCrypto } from "@js-stack/hot-update/js-crypto";

const updates = createHotUpdate({
  app: "news",
  url: "https://cdn.example.com/news/",
  builtin: "./builtin/news/",
  publicKeys: { k1: { kty: "EC", crv: "P-256", x: "x", y: "y" } },
  shellVersion: "1.0.0",
  shared: () => host.shared(),
  crypto: webCrypto() || jsCrypto,
});
const host = createMicroHost({
  apps: [{ name: "news", manifest: "hot-update:news" }],
  plugins: [updates.plugin],
  fallback: (error) => ({ mount: (el) => void ((el as HTMLElement).textContent = error.message) }),
});
host.mount("news", document.body).then(() => updates.markReady());
