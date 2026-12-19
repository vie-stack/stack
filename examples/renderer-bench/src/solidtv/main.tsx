/** @jsxImportSource @solidtv/solid */
// The home screen on @solidtv/solid 2.0.0-1 and @solidtv/renderer 2.1 (WebGL, MSDF text, the
// default shaders for rounded corners, borders and shadows), set up as tv-ui's apps/ott does.
// ?scene=mixed&rows=<n> draws the mixed scene (src/mixed/scene.ts) instead (?vvirtual=0: every row
// made, not only those around the screen).
import { mounted } from "../bench";
import { Config, createRenderer, loadFonts } from "@solidtv/solid";
import { useFocusManager } from "@solidtv/solid/primitives";
import { registerDefaultShaders } from "@solidtv/solid/shaders";
import { App } from "./App";
import { MixedApp } from "./Mixed";
import { mixedMounted } from "../mixed/run";
import { rowsParam, virtualRowsParam } from "../mixed/scene";
import { FONT, STAGE } from "../data";

Config.rendererOptions = {
  appWidth: STAGE.width,
  appHeight: STAGE.height,
  deviceLogicalPixelRatio: 1,
  clearColor: 0x0b0b0fff,
};
Config.fontSettings.fontFamily = FONT;
const { renderer, render } = createRenderer(undefined, "app");
registerDefaultShaders(renderer as unknown as Parameters<typeof registerDefaultShaders>[0]);

loadFonts([
  {
    type: "msdf",
    fontFamily: FONT,
    atlasUrl: "./fonts/Roboto-Regular.png",
    atlasDataUrl: "./fonts/Roboto-Regular.json",
  },
]).then(() => {
  const mixed = new URLSearchParams(location.search).get("scene") === "mixed";
  // Made once: a prop expression is read again at every use.
  const rows = rowsParam(location.search);
  const virtualRows = virtualRowsParam(location.search);
  render(() => {
    useFocusManager();
    return mixed ? <MixedApp rows={rows} virtualRows={virtualRows} /> : <App />;
  });
  Object.assign(globalThis, { __renderer: renderer });
  (mixed ? mixedMounted : mounted)("@solidtv/renderer");
});
