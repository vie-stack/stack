// vs: plain-renderer
// Bars in the place of text not drawn yet, on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createTextSkeleton } from "@js-stack/renderer/text-skeleton";
const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
createTextSkeleton(renderer, { color: () => 0x3e4042ff, highlight: () => 0x4e5052ff });
