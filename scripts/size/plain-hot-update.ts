// The plain host with hot updates of one mini app: the base for hot-update's opt-in parts. It must
// hold no module of an opt-in subpath (js-crypto, node; solid, remote, vite).
import { createMicroHost } from "@js-stack/micro";
import { createHotUpdate } from "@js-stack/hot-update";

const updates = createHotUpdate({
  app: "news",
  url: "https://cdn.example.com/news/",
  builtin: "./builtin/news/",
  publicKeys: { k1: { kty: "EC", crv: "P-256", x: "x", y: "y" } },
  shellVersion: "1.0.0",
  shared: () => host.shared(),
});
const host = createMicroHost({
  apps: [{ name: "news", manifest: "hot-update:news" }],
  plugins: [updates.plugin],
  fallback: (error) => ({ mount: (el) => void ((el as HTMLElement).textContent = error.message) }),
});
host.mount("news", document.body).then(() => updates.markReady());
