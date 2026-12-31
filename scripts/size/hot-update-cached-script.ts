// vs: plain-hot-update
// Mini apps built as plain scripts, whose compiled code the engine keeps.
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate } from "@js-stack/hot-update";
import { cachedScripts } from "@js-stack/hot-update/cached-script";

const updates = createHotUpdate({
  app: "news",
  url: "https://cdn.example.com/news/",
  builtin: "./builtin/news/",
  publicKeys: { k1: { kty: "EC", crv: "P-256", x: "x", y: "y" } },
  shellVersion: "1.0.0",
  shared: () => host.shared(),
  ...cachedScripts({ url: "https://cdn.example.com/news/" }),
});
const host = createMicroHost({
  apps: [{ name: "news", manifest: "hot-update:news" }],
  plugins: [updates.plugin],
  fallback: (error) => ({ mount: (el) => void ((el as HTMLElement).textContent = error.message) }),
});
host.mount("news", document.body).then(() => updates.markReady());
