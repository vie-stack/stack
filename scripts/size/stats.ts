// vs: plain-renderer
// The fps overlay on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createStatsOverlay } from "@js-stack/renderer/stats";

const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
createStatsOverlay(renderer);
