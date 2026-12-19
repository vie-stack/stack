// The browser globals an app on @js-stack/renderer reads that `@nativescript/canvas-polyfill`
// lacks, or installs in a shape the app cannot use. Install them after the polyfill and before
// the app's own code runs.
import { createHostEvent, createListenerMap, propagationStopped, type HostEvent, type HostListener } from "./events";

/** Options of {@link installShims}. */
export interface ShimOptions {
  /**
   * The app folder, which `location` points into and relative URLs resolve against. Default
   * `document.baseURI`, which the polyfill sets to the app folder.
   */
  appPath?: string;
  /** `location.search` the app starts with, as a browser's query string (`"?stats"`). Default `""`. */
  search?: string;
  /** `location.hash` the app starts with (`"#/home"`). Default `""`. */
  hash?: string;
  /**
   * Refuses Web Workers made from a `blob:` URL, so code that makes one falls back to the main
   * thread: a worker runs without the polyfill (no `XMLHttpRequest`, no `createImageBitmap`). The
   * renderer's image decoder is such code. Default `true`.
   */
  refuseBlobWorkers?: boolean;
  /** The global object to install on. Default `globalThis` (tests pass a stand-in). */
  host?: object;
}

/** What {@link installShims} installed. */
export interface InstalledShims {
  /** The app folder `location` points into. */
  appPath: string;
  /** The `location` the app reads. */
  location: HostLocation;
}

/** `location` on the host: a `file:` URL of `index.html` in the app folder. */
export interface HostLocation {
  readonly protocol: string;
  readonly host: string;
  readonly hostname: string;
  readonly port: string;
  readonly origin: string;
  readonly pathname: string;
  href: string;
  search: string;
  hash: string;
  assign(url: string): void;
  replace(url: string): void;
  reload(): void;
  toString(): string;
}

/** An object with DOM-style listener methods, as the shims leave `document` and `window`. */
export interface HostTarget {
  addEventListener(type: string, listener: HostListener | null, options?: unknown): void;
  removeEventListener(type: string, listener: HostListener | null, options?: unknown): void;
  dispatchEvent(event: HostEvent): boolean;
}

type Host = Record<string, unknown> & {
  window?: Record<string, unknown>;
  document?: Record<string, unknown>;
};

const MARK = "__vieStackShims";

/**
 * Installs the shims on the global object, once (a second call returns what the first installed):
 *
 * - `document.addEventListener`, `removeEventListener` and `dispatchEvent` that work, and events
 *   dispatched on `document` that bubble on to `window`, as in a browser: the remote's key events
 *   are dispatched there, so key listeners on either object hear them.
 * - `window.dispatchEvent` (and the global `addEventListener`) on the same listeners;
 *   `window.addEventListener` still registers with the polyfill too, for the events it raises.
 * - `location`: a `file:` URL of `index.html` in the app folder, with the `search` and `hash`
 *   you pass, in place of the polyfill's empty one. Setting `hash` raises `hashchange`; leaving
 *   the page (`href`, `assign`) has nowhere to go and is ignored with a warning. `history` moves
 *   over the same `location` and raises `popstate`.
 * - `XMLHttpRequest` (and `fetch`, built on it) reading URLs relative to the page, `/` paths and
 *   the bundle's `file:///app/` from the app folder: the polyfill reads only `file://`, `~/` and
 *   absolute file paths.
 * - Workers from `blob:` URLs refused (see {@link ShimOptions.refuseBlobWorkers}).
 */
export function installShims(options: ShimOptions = {}): InstalledShims {
  const host = (options.host || globalThis) as Host;
  const done = host[MARK] as InstalledShims | undefined;
  if (done) return done;
  const win = (host.window || host) as Host;
  const doc = (host.document || win.document) as Record<string, unknown> | undefined;
  const base = options.appPath || (doc && typeof doc.baseURI === "string" ? doc.baseURI : "") || "/app";
  const appPath = base.replace(/^file:\/\//, "").replace(/\/+$/, "");

  shimEvents(host, win, doc);
  const location = shimLocation(host, win, appPath, options.search || "", options.hash || "");
  shimXhr(host, location, appPath);
  if (options.refuseBlobWorkers !== false) shimWorkers(host, win);

  const installed: InstalledShims = { appPath, location };
  Object.defineProperty(host, MARK, { value: installed, configurable: true });
  return installed;
}

function shimEvents(host: Host, win: Host, doc: Record<string, unknown> | undefined): void {
  const windowListeners = createListenerMap();
  const polyAdd = win.addEventListener as ((t: string, l: unknown, o?: unknown) => void) | undefined;
  const polyRemove = win.removeEventListener as ((t: string, l: unknown, o?: unknown) => void) | undefined;
  // The polyfill calls a listener with a copy of the event; its own events are plain data. Ours
  // reach the listener through the map, so the polyfill gets a wrapper that skips them.
  const wrappers = new WeakMap<object, (e: unknown) => void>();
  const ours = new WeakSet<object>();
  const target: HostTarget = {
    addEventListener(type, listener, opts) {
      windowListeners.add(type, listener, opts);
      if (typeof polyAdd === "function" && listener && !wrappers.has(listener)) {
        const wrapper = (e: unknown) => {
          if (e && ours.has(e as object)) return;
          if (typeof listener === "function") listener.call(win, e as HostEvent);
          else listener.handleEvent(e as HostEvent);
        };
        wrappers.set(listener, wrapper);
        try {
          polyAdd.call(win, type, wrapper, opts);
        } catch {
          // The polyfill's emitter refused it: ours still has the listener.
        }
      }
    },
    removeEventListener(type, listener, opts) {
      windowListeners.remove(type, listener, opts);
      const wrapper = listener && wrappers.get(listener);
      if (wrapper && typeof polyRemove === "function") {
        wrappers.delete(listener!);
        try {
          polyRemove.call(win, type, wrapper, opts);
        } catch {
          // Nothing to remove there.
        }
      }
    },
    dispatchEvent(event) {
      ours.add(event);
      if (!event.target) event.target = win;
      windowListeners.dispatch(win, event);
      return !event.defaultPrevented;
    },
  };
  for (const obj of win === host ? [host] : [win, host]) {
    obj.addEventListener = target.addEventListener;
    obj.removeEventListener = target.removeEventListener;
    obj.dispatchEvent = target.dispatchEvent;
  }
  if (!doc) return;
  const documentListeners = createListenerMap();
  doc.addEventListener = (type: string, listener: HostListener | null, opts?: unknown) =>
    documentListeners.add(type, listener, opts);
  doc.removeEventListener = (type: string, listener: HostListener | null, opts?: unknown) =>
    documentListeners.remove(type, listener, opts);
  doc.dispatchEvent = (event: HostEvent) => {
    ours.add(event);
    if (!event.target) event.target = doc;
    documentListeners.dispatch(doc, event);
    if (event.bubbles && !propagationStopped(event)) windowListeners.dispatch(win, event);
    return !event.defaultPrevented;
  };
}

function shimLocation(host: Host, win: Host, appPath: string, search: string, hash: string): HostLocation {
  const pathname = appPath + "/index.html";
  const withMark = (s: string, mark: string) => (s === "" || s === mark ? "" : s.charAt(0) === mark ? s : mark + s);
  const state = { search: withMark(search, "?"), hash: withMark(hash, "#") };
  const fire = (type: string, extra: object) =>
    (win.dispatchEvent as HostTarget["dispatchEvent"])(createHostEvent(type, { cancelable: false }, extra));
  const setHash = (value: string) => {
    const next = withMark(value, "#");
    if (next === state.hash) return;
    const oldURL = location.href;
    state.hash = next;
    entries.splice(index + 1);
    entries.push({ state: null, search: state.search, hash: next });
    index = entries.length - 1;
    fire("hashchange", { oldURL, newURL: location.href });
  };
  const leave = (url: string) => {
    // Only a change of hash stays on the page; there is no other page to go to.
    const i = url.indexOf("#");
    if (i >= 0 && (i === 0 || url.slice(0, i) === location.href.split("#")[0])) setHash(url.slice(i));
    else console.warn(`location: "${url}" is another page, and an Apple TV app has only this one. Ignored.`);
  };
  const location: HostLocation = {
    protocol: "file:",
    host: "",
    hostname: "",
    port: "",
    origin: "null",
    pathname,
    get href() {
      return "file://" + pathname + state.search + state.hash;
    },
    set href(url: string) {
      leave(url);
    },
    get search() {
      return state.search;
    },
    set search(value: string) {
      if (withMark(value, "?") !== state.search) leave("?" + value);
    },
    get hash() {
      return state.hash;
    },
    set hash(value: string) {
      setHash(value);
    },
    assign: (url) => leave(url),
    replace: (url) => leave(url),
    reload: () => console.warn("location.reload(): an Apple TV app cannot reload its page. Ignored."),
    toString: () => location.href,
  };

  interface Entry {
    state: unknown;
    search: string;
    hash: string;
  }
  const entries: Entry[] = [{ state: null, search: state.search, hash: state.hash }];
  let index = 0;
  const entryFor = (data: unknown, url?: string | null): Entry => {
    if (url === undefined || url === null || url === "") return { state: data, search: state.search, hash: state.hash };
    const h = url.indexOf("#");
    const before = h >= 0 ? url.slice(0, h) : url;
    const q = before.indexOf("?");
    return {
      state: data,
      search: h === 0 ? state.search : q >= 0 ? before.slice(q) : "",
      hash: h >= 0 ? url.slice(h) : "",
    };
  };
  const go = (delta = 0) => {
    const to = index + delta;
    if (delta === 0 || to < 0 || to >= entries.length) return;
    const oldURL = location.href;
    index = to;
    const e = entries[to]!;
    const hashChanged = e.hash !== state.hash;
    state.search = e.search;
    state.hash = e.hash;
    fire("popstate", { state: e.state });
    if (hashChanged) fire("hashchange", { oldURL, newURL: location.href });
  };
  const history = {
    scrollRestoration: "auto",
    get length() {
      return entries.length;
    },
    get state() {
      return entries[index]!.state;
    },
    pushState(data: unknown, _title: string, url?: string | null) {
      const e = entryFor(data, url);
      entries.splice(index + 1);
      entries.push(e);
      index = entries.length - 1;
      state.search = e.search;
      state.hash = e.hash;
    },
    replaceState(data: unknown, _title: string, url?: string | null) {
      const e = entryFor(data, url);
      entries[index] = e;
      state.search = e.search;
      state.hash = e.hash;
    },
    go,
    back: () => go(-1),
    forward: () => go(1),
  };
  for (const obj of win === host ? [host] : [win, host]) {
    define(obj, "location", location);
    define(obj, "history", history);
  }
  const self = host.self as Host | undefined;
  if (self && self !== win && self !== host) define(self, "location", location);
  return location;
}

function define(obj: object, name: string, value: unknown): void {
  try {
    Object.defineProperty(obj, name, { value, configurable: true, writable: true });
  } catch {
    (obj as Record<string, unknown>)[name] = value;
  }
}

/** Joins a relative path onto a folder path: `.` and `..` segments resolved. */
function joinPath(dir: string, rel: string): string {
  const out = dir.split("/");
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length > 1) out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

/**
 * The URL the polyfill's `XMLHttpRequest` can read for `url` on a page at `location`: a URL with
 * a scheme as it is (`file:///app/...`, the bundle's public path, mapped into the app folder), a
 * path from the root or relative to the page as a `file://` URL into the app folder.
 */
export function resolveAppUrl(url: string, appPath: string, location: { pathname: string } | null = null): string {
  if (url.indexOf("file:///app/") === 0) return "file://" + joinPath(appPath, url.slice("file:///app/".length));
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.indexOf("~/") === 0) return url;
  if (url.indexOf("//") === 0) return "https:" + url;
  const clean = url.replace(/[?#].*$/, "");
  if (clean.charAt(0) === "/")
    return "file://" + (clean.indexOf(appPath + "/") === 0 ? clean : joinPath(appPath, clean));
  const page = location ? location.pathname : appPath + "/index.html";
  return "file://" + joinPath(page.slice(0, page.lastIndexOf("/")), clean);
}

function shimXhr(host: Host, location: HostLocation, appPath: string): void {
  const Xhr = host.XMLHttpRequest as { prototype: { open?: (...args: unknown[]) => void } } | undefined;
  const open = Xhr && Xhr.prototype && Xhr.prototype.open;
  if (typeof open !== "function") return;
  Xhr!.prototype.open = function (this: unknown, method: unknown, url: unknown, ...rest: unknown[]) {
    const target = typeof url === "string" ? resolveAppUrl(url, appPath, location) : url;
    return open.call(this, method, target, ...rest);
  };
}

function shimWorkers(host: Host, win: Host): void {
  const Base = host.Worker as (new (url: unknown, options?: unknown) => object) | undefined;
  if (typeof Base !== "function") return;
  const Native = Base;
  function Worker(this: unknown, url: unknown, opts?: unknown) {
    const href = typeof url === "string" ? url : url && typeof url === "object" ? String(url) : "";
    if (href.indexOf("blob:") === 0)
      throw new Error("A Worker from a blob: URL has no browser globals on Apple TV: run that work here instead.");
    return new Native(url, opts);
  }
  Worker.prototype = Native.prototype;
  for (const obj of win === host ? [host] : [win, host]) define(obj, "Worker", Worker);
}
