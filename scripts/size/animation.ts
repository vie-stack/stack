// vs: plain-renderer
// Tweens and springs on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createAnimator } from "@js-stack/renderer/animation";

const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
const animator = createAnimator(renderer);
animator.tween(card, { scale: 1.08 }, { duration: 150 });
animator.spring(card, { x: 128 });
