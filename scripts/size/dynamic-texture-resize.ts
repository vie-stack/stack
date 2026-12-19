// vs: plain-renderer
// Live canvas pixels and another stage size at run time, on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createDynamicTexture } from "@js-stack/renderer/dynamic-texture";
import { resize } from "@js-stack/renderer/resize";
const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
const live = createDynamicTexture(document.createElement("canvas"));
card.texture = live;
live.update();
addEventListener("resize", () => resize(renderer, innerWidth, innerHeight, devicePixelRatio));
