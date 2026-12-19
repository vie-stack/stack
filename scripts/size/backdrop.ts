// vs: plain-renderer
// A panel drawn as a blur of what is behind it, on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createBackdrop } from "@js-stack/renderer/backdrop";
const renderer = createRenderer({ target: document.body });
renderer.root.insert(renderer.createNode({ w: 1920, h: 1080, src: "hero.jpg" }));
const panel = renderer.createNode({ w: 360, h: 1080, color: 0x1b1d22ff });
panel.insert(renderer.createNode({ x: 24, y: 120, text: "Home", fontSize: 28 }));
renderer.root.insert(panel);
panel.texture = createBackdrop({ blur: 28, tint: 0x1b1d22a6 });
