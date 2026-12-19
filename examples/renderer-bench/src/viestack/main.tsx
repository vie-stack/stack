/** @jsxImportSource @js-stack/renderer/solid */
// The home screen on @js-stack/renderer, with @vie-stack/focus. ?virtual=0 makes every card (no
// virtual rails); ?preload=<n> preloads the posters of n cards on each side of a virtual rail's
// made ones (default 8, 0: none); ?stats shows the renderer's overlay; ?damage redraws only what
// changed; ?repeat handles keys with @vie-stack/focus/repeat (a held arrow waits for the frame of
// its previous move); ?sized loads each poster at the size it is drawn
// (`createImageUrlDecoder`, as from a resizing CDN);
// ?scene=mixed&rows=<n> draws the mixed scene (src/mixed/scene.ts) instead, its rows made only
// around the screen (?vvirtual=0: every row); there ?glide[=<ms>] scrolls each rail at a constant
// speed of one item per <ms> (`@js-stack/renderer/glide`, default 90 ms) instead of the 250 ms ease.
import { mounted } from "../bench";
import { createRenderer } from "@js-stack/renderer";
import { createAnimator } from "@js-stack/renderer/animation";
import { createGlide, type Glide } from "@js-stack/renderer/glide";
import { createStatsOverlay } from "@js-stack/renderer/stats";
import { createImageUrlDecoder } from "@js-stack/renderer/image-url";
import { render } from "@js-stack/renderer/solid";
import { createFocusEngine } from "@vie-stack/focus";
import { createKeyRepeat } from "@vie-stack/focus/repeat";
import { App } from "./App";
import { MixedApp } from "./Mixed";
import { mixedMounted } from "../mixed/run";
import { rowsParam, virtualRowsParam } from "../mixed/scene";
import { COLORS, FONT, STAGE } from "../data";

const params = new URLSearchParams(location.search);
const renderer = createRenderer({
  target: document.getElementById("app")!,
  width: STAGE.width,
  height: STAGE.height,
  clearColor: COLORS.bg,
  damage: params.has("damage"),
  // The poster files scripts/images.mjs writes at the sizes the cards draw them (SIZED there).
  imageDecoder: params.has("sized")
    ? createImageUrlDecoder((src, w, h) =>
        /poster-\d+\.png$/.test(src) && /^(240x360|259x389)$/.test(w + "x" + h)
          ? src.replace(".png", `@${w}x${h}.png`)
          : src,
      )
    : undefined,
});
const animator = createAnimator(renderer);
// One glide per item step (rails of a kind share it): its speed is one item per `perItem` ms.
const perItem = Number(params.get("glide")) || 90;
const glides = new Map<number, Glide>();
const railAnimator = (step: number) => {
  if (!params.has("glide")) return animator;
  let g = glides.get(step);
  if (!g) glides.set(step, (g = createGlide(renderer, { speed: (step * 1000) / perItem })));
  return g;
};
const focus = createFocusEngine();
if (params.has("repeat")) {
  const keys = createKeyRepeat(focus);
  renderer.onFrame(() => keys.drawn());
  addEventListener("keydown", (e) => keys.keydown(e) && e.preventDefault());
  addEventListener("keyup", (e) => keys.keyup(e) && e.preventDefault());
} else
  addEventListener("keydown", (e) => {
    if (focus.handleKey(e)) e.preventDefault();
  });

const font = new FontFace(FONT, "url(./fonts/Roboto-Regular.woff)");
font
  .load()
  .then((f) => (document as unknown as { fonts: { add(f: FontFace): void } }).fonts.add(f))
  .catch(() => {})
  .then(() => {
    const virtual = params.get("virtual") !== "0";
    const preload = params.has("preload") ? Number(params.get("preload")) : 8;
    const mixed = params.get("scene") === "mixed";
    // Made once: a prop expression is read again at every use.
    const rows = rowsParam(location.search);
    const virtualRows = virtualRowsParam(location.search);
    render(
      () =>
        mixed ? (
          <MixedApp
            animator={animator}
            railAnimator={railAnimator}
            renderer={renderer}
            rows={rows}
            virtual={virtual}
            virtualRows={virtualRows}
            preload={preload}
          />
        ) : (
          <App animator={animator} renderer={renderer} virtual={virtual} preload={preload} />
        ),
      renderer,
      focus,
    );
    if (params.has("stats")) createStatsOverlay(renderer);
    Object.assign(globalThis, { __renderer: renderer, __focus: focus });
    (mixed ? mixedMounted : mounted)("@js-stack/renderer");
  });
