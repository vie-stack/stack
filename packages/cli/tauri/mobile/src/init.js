// The page side of the tvs mobile shell, run before the page's own scripts on every page.
(function () {
  if (window.__tvsMobile) return;
  window.__tvsMobile = true;

  // The theme color: the page's <meta name="theme-color">, and its background for the shell to
  // use when neither the page nor the config names one. Both as #rrggbb.
  var canvas = document.createElement("canvas").getContext("2d");
  function hex(color) {
    if (!color || !canvas) return null;
    canvas.fillStyle = "#000001";
    canvas.fillStyle = color;
    var c = canvas.fillStyle;
    return /^#[0-9a-f]{6}$/i.test(c) && !(c === "#000001" && color !== "#000001") ? c : null;
  }
  function background() {
    var els = [document.body, document.documentElement];
    for (var i = 0; i < els.length; i++) {
      if (!els[i]) continue;
      var c = getComputedStyle(els[i]).backgroundColor;
      if (c && !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(c)) return hex(c);
    }
    return null;
  }
  var last = "";
  function send() {
    var meta = document.querySelector('meta[name="theme-color"]');
    var payload = { meta: hex(meta && meta.getAttribute("content")), background: background() };
    var key = payload.meta + " " + payload.background;
    if (key === last || !window.__TAURI_INTERNALS__) return;
    last = key;
    window.__TAURI_INTERNALS__.invoke("plugin:tvs-mobile|theme", payload).catch(function () {});
  }
  function watch() {
    send();
    new MutationObserver(send).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["content", "class", "style"],
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
  else watch();
  window.addEventListener("load", send);

  // Android's Back button: the shell sets __tvsBackPending to the press's number and sends a real
  // Escape key. A listener on window in the bubble phase runs after the page's own (on document and
  // below), so it knows whether one called preventDefault(), even when the page then navigates.
  function answer(id, handled) {
    if (window.__TAURI_INTERNALS__)
      window.__TAURI_INTERNALS__.invoke("plugin:tvs-mobile|back", { id: id, handled: handled }).catch(function () {});
  }
  var seen = 0;
  window.addEventListener("keydown", function (e) {
    var id = window.__tvsBackPending;
    if (e.keyCode !== 27 || !id) return;
    window.__tvsBackPending = 0;
    seen = id;
    answer(id, e.defaultPrevented);
  });
  // A listener that stopped the event before window: the event was the page's, so it took it.
  window.addEventListener(
    "keydown",
    function (e) {
      var id = window.__tvsBackPending;
      if (e.keyCode !== 27 || !id) return;
      setTimeout(function () {
        if (seen === id || window.__tvsBackPending !== id) return;
        window.__tvsBackPending = 0;
        answer(id, true);
      }, 0);
    },
    true,
  );
})();
