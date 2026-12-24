// vs: plain-renderer
// The renderer on the DOM (`@js-stack/renderer/dom`) with the nodes of plain-renderer: it replaces the
// WebGL renderer rather than adding to it, so its cost over plain-renderer is negative. It holds no
// StyleX code (its CSS is a string compiled at the package's build) and nothing of the WebGL modules.
import { createDomRenderer } from "@js-stack/renderer/dom";

const renderer = createDomRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
