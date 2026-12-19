// A renderer with a few nodes: the base for the renderer's opt-in parts. It must hold no module of
// an opt-in subpath (animation, virtual, stats, dynamic-texture, resize, subpixel,
// solid) and nothing of @vie-stack/focus.
import { createRenderer } from "@js-stack/renderer";

const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
