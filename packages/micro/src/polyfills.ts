// The legacy polyfills, opt-in: import { LEGACY_POLYFILLS } from "@js-stack/micro/polyfills". The
// Vite preset's TV preset (`microFederation({ preset: "tv" })`) loads it by itself; import it only
// to put the script on a page another way.

/**
 * Built-ins that Solid 2 and the federation runtime call and Chromium 68 lacks, as the source of a
 * classic script for the page's `<head>`: `globalThis` (Chromium 71), `queueMicrotask` (71),
 * `Array.prototype.flat` and `flatMap` (69), `Object.fromEntries` (73). Each is defined only when
 * missing. The TV preset puts it first in the host's index.html; a mini app runs on the host's page.
 */
export const LEGACY_POLYFILLS = `(function (g) {
  if (typeof globalThis === "undefined") g.globalThis = g;
  if (typeof g.queueMicrotask !== "function")
    g.queueMicrotask = function (cb) {
      Promise.resolve().then(cb).catch(function (e) { setTimeout(function () { throw e; }); });
    };
  function def(o, k, v) { if (!o[k]) Object.defineProperty(o, k, { value: v, configurable: true, writable: true }); }
  function flat(a, d) {
    return a.reduce(function (r, x) { return r.concat(Array.isArray(x) && d > 0 ? flat(x, d - 1) : [x]); }, []);
  }
  def(Array.prototype, "flat", function (d) { return flat(this, d === undefined ? 1 : Number(d)); });
  def(Array.prototype, "flatMap", function (f, t) { return flat(this.map(f, t), 1); });
  def(Object, "fromEntries", function (it) {
    var o = {};
    Array.from(it, function (e) { o[e[0]] = e[1]; });
    return o;
  });
})(typeof self !== "undefined" ? self : window);`;

/**
 * What the federation runtime, Solid 2 and `@js-stack/hot-update` also need on Chrome 53 (webOS 4), on
 * top of {@link LEGACY_POLYFILLS}: `Object.values`, `Object.entries` and
 * `Object.getOwnPropertyDescriptors` (Chrome 54), `padStart` and `padEnd` (57),
 * `Promise.prototype.finally` and `Symbol.asyncIterator` (63). Each is defined only when missing. The
 * webOS 4 preset puts it in the page after {@link LEGACY_POLYFILLS}.
 */
export const WEBOS4_POLYFILLS = `(function () {
  function def(o, k, v) { if (!o[k]) Object.defineProperty(o, k, { value: v, configurable: true, writable: true }); }
  def(Object, "values", function (o) { return Object.keys(o).map(function (k) { return o[k]; }); });
  def(Object, "entries", function (o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }); });
  def(Object, "getOwnPropertyDescriptors", function (o) {
    var out = {};
    Reflect.ownKeys(o).forEach(function (k) { out[k] = Object.getOwnPropertyDescriptor(o, k); });
    return out;
  });
  function fill(s, n, by) {
    by = by === undefined ? " " : String(by);
    n = Math.floor(n) - s.length;
    return n > 0 && by ? by.repeat(Math.ceil(n / by.length)).slice(0, n) : "";
  }
  def(String.prototype, "padStart", function (n, by) { return fill(this, n, by) + this; });
  def(String.prototype, "padEnd", function (n, by) { return this + fill(this, n, by); });
  def(Promise.prototype, "finally", function (f) {
    return this.then(
      function (v) { return Promise.resolve(f()).then(function () { return v; }); },
      function (e) { return Promise.resolve(f()).then(function () { throw e; }); }
    );
  });
  if (!Symbol.asyncIterator) Object.defineProperty(Symbol, "asyncIterator", { value: Symbol("Symbol.asyncIterator") });
})();`;
