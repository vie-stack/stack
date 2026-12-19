// The home and mixed scenes directly on @lightningjs/renderer 3 (WebGL, MSDF text via
// SdfTextRenderer, Rounded / RoundedWithBorder / RoundedWithBorderAndShadow shaders).
// ?scene=mixed&rows=<n> draws the mixed scene (src/mixed/scene.ts) instead (?vvirtual=0: every row
// made, not only those around the screen).
import { mounted } from "../bench";
import { RendererMain } from "@lightningjs/renderer";
import { WebGlRenderer, SdfTextRenderer, shaders } from "@lightningjs/renderer/webgl";
import { mountHome } from "./App";
import { mountMixed } from "./Mixed";
import { mixedMounted } from "../mixed/run";
import { rowsParam, virtualRowsParam } from "../mixed/scene";
import { FONT, STAGE } from "../data";

const renderer = new RendererMain(
  {
    appWidth: STAGE.width,
    appHeight: STAGE.height,
    deviceLogicalPixelRatio: 1,
    devicePhysicalPixelRatio: 1,
    clearColor: 0x0b0b0fff,
    renderEngine: WebGlRenderer,
    fontEngines: [SdfTextRenderer],
  },
  "app",
);

renderer.stage.shManager.registerShaderType("rounded", shaders.Rounded);
renderer.stage.shManager.registerShaderType("roundedWithBorder", shaders.RoundedWithBorder);
renderer.stage.shManager.registerShaderType("roundedWithBorderAndShadow", shaders.RoundedWithBorderAndShadow);

renderer.stage
  .preloadFont("sdf", {
    fontFamily: FONT,
    atlasUrl: "./fonts/Roboto-Regular.png",
    atlasDataUrl: "./fonts/Roboto-Regular.json",
  })
  .then(() => {
    const mixed = new URLSearchParams(location.search).get("scene") === "mixed";
    if (mixed) {
      const rows = rowsParam(location.search);
      const virtualRows = virtualRowsParam(location.search);
      mountMixed(renderer, rows, virtualRows);
    } else {
      mountHome(renderer);
    }
    Object.assign(globalThis, { __renderer: renderer });
    (mixed ? mixedMounted : mounted)("@lightningjs/renderer");
  });
