import { Errored, Loading, createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { createMicroHost, type MicroError, type MicroPlugin } from "@js-stack/micro";
import { MiniApp } from "@js-stack/micro/solid";
import { createHotUpdate, webCrypto, type HotUpdateStatus, type Launch } from "@js-stack/hot-update";
import { createHotUpdateAtStart } from "@js-stack/hot-update/at-start";
import { jsCrypto } from "@js-stack/hot-update/js-crypto";
import { localStorageFallback } from "@js-stack/hot-update/local-storage";
import { scriptRemotes } from "@js-stack/hot-update/script";
import { cachedScripts } from "@js-stack/hot-update/cached-script";
import { goBackToBuiltin } from "@js-stack/hot-update/builtin";

// Query parameters of the example page:
// - ?direct: load hello from its own server (http://localhost:5181) without hot-update.
// - ?channel=production|beta|next|kill: the release channel to follow (see scripts/release.mjs).
// - ?readyTimeout=<ms>: how long a stored version has to report ready (default 5000).
// - ?atstart[=<ms>]: take an update during the start, waiting that long for it (default 5000).
// - ?cdn=<url>: another release folder (its manifests must be signed with the same key).
// - ?cached (the webOS 4 build only): run hello's script from its URL, so the engine keeps its compiled code.
// - ?jscrypto: verify with the JavaScript fallback instead of crypto.subtle.
const params = new URLSearchParams(location.search);
const direct = params.has("direct");
// The build for webOS 4 (scripts/webos4-check.mjs): hello is a plain script there, run by a script tag,
// and a version IndexedDB has no room for is kept in localStorage.
const webos4 = import.meta.env.VITE_WEBOS4 === "1";
const manifest = import.meta.env.VITE_HELLO_MANIFEST || "http://localhost:5181/mf-manifest.json";

const url = params.get("cdn") || import.meta.env.VITE_HOT_UPDATE_URL || "http://localhost:5182/hello/";

const [status, setStatus] = createSignal<HotUpdateStatus>({ state: "idle" });
const [launch, setLaunch] = createSignal<Launch>();
const [ready, setReady] = createSignal(false);

// Hot updates of hello: the built-in copy (1.0.0, shipped in this app's dist/builtin) runs until a
// release from the CDN has been downloaded and verified; it then runs from the next start, or with
// ?atstart from this one when it is there in time.
const create = params.has("atstart") ? createHotUpdateAtStart : createHotUpdate;
const updates = create({
  app: "hello",
  url,
  channel: params.get("channel") || "production",
  builtin: "./builtin/hello/",
  publicKeys: __HOT_UPDATE_KEYS__,
  shellVersion: "1.0.0",
  shared: () => host.shared(),
  readyTimeout: Number(params.get("readyTimeout") || 5000),
  crypto: params.has("jscrypto") ? jsCrypto : webCrypto() || jsCrypto,
  onStatus: setStatus,
  ...(params.has("atstart") ? { startTimeout: Number(params.get("atstart") || 5000) } : {}),
  ...(webos4 ? { moduleEnv: scriptRemotes(), store: localStorageFallback() } : {}),
  ...(webos4 && params.has("cached") ? cachedScripts({ url }) : {}),
});
if (!direct) updates.start().then(setLaunch);

// The host registers its mini apps at runtime: hello (through hot-update, or from its own server
// with ?direct), and one that does not exist, to show the fallback.
const plugins: MicroPlugin[] = direct ? [] : [updates.plugin];
const host = createMicroHost({
  apps: [
    { name: "hello", manifest: direct ? manifest : "hot-update:hello" },
    { name: "missing", manifest: "http://localhost:5199/mf-manifest.json" },
  ],
  plugins,
  fallback: (error) => ({ component: () => <p class="error">Fallback: {error.message}</p> }),
  onError: (error) => console.warn(`[host] ${error.code}: ${error.message}`),
});

// The mini app reports that it works; hot-update then keeps this version as the last good one.
const onReady = () => {
  setReady(true);
  // A stored version whose code threw was replaced by the built-in one since the start.
  setLaunch(updates.launch());
  if (!direct) updates.markReady();
};

function describe(s: HotUpdateStatus): string {
  switch (s.state) {
    case "downloading":
      return `downloading ${s.version} (${s.done} of ${s.total} bytes)`;
    case "ready":
      return `${s.version} is ready: it runs at the next start`;
    case "needs-store-update":
      return `${s.version} needs a store update${s.reason.minShell ? ` (shell ${s.reason.minShell})` : ""}`;
    case "error":
      return `error ${s.error.code}: ${s.error.message}`;
    case "applying":
    case "up-to-date":
    case "not-in-rollout":
    case "rejected":
    case "not-ready":
      return `${s.state} ${s.version}`;
    default:
      return s.state;
  }
}

function Updates() {
  const l = () => launch();
  return (
    <section class="updates">
      <p id="launch">
        {direct
          ? "hot-update off (?direct)"
          : l()
            ? `Running hello ${l()!.version} (${l()!.source === "builtin" ? "built-in" : "stored"})` +
              (l()!.rolledBack ? `, rolled back from ${l()!.rolledBack!.from} (${l()!.rolledBack!.reason})` : "")
            : "Starting…"}
      </p>
      <p>
        Update: <span id="update">{describe(status())}</span>{" "}
        <button onClick={() => updates.applyNow()}>apply now</button>{" "}
        <button onClick={() => updates.check()}>check again</button>{" "}
        <button id="go-back" onClick={() => goBackToBuiltin(updates).then((now) => now || location.reload())}>
          back to the built-in version
        </button>
      </p>
      <p>
        Ready: <span id="ready">{ready() ? "yes" : "not yet"}</span>
      </p>
    </section>
  );
}

function App() {
  const [name, setName] = createSignal("hello");
  let slot!: HTMLDivElement;
  let unmount: (() => void) | undefined;
  const mountIt = async () => {
    unmount?.();
    unmount = (await host.mount("hello", slot, { who: "mount()" })).unmount;
  };
  return (
    <main>
      <h1>shell</h1>
      <Updates />
      <p>
        Mini app: <button onClick={() => setName("hello")}>hello</button>{" "}
        <button onClick={() => setName("missing")}>missing (falls back)</button>
      </p>
      <div class="slot" id="solid-slot">
        <Errored fallback={(err) => <p class="error">{String((err() as MicroError).message)}</p>}>
          <Loading fallback={<p>Loading {name()}…</p>}>
            <MiniApp host={host} name={name()} props={{ who: "shell", onReady }} />
          </Loading>
        </Errored>
      </div>
      <p>
        Framework-free path: <button onClick={mountIt}>host.mount("hello", element)</button>{" "}
        <button onClick={() => (unmount?.(), (unmount = undefined))}>unmount</button>
      </p>
      <div class="slot" id="mount-slot" ref={slot} />
    </main>
  );
}

render(() => <App />, document.getElementById("root")!);
