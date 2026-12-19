// vs: plain-renderer
// A virtual rail (with its animator) on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createAnimator } from "@js-stack/renderer/animation";
import { createVirtualList } from "@js-stack/renderer/virtual";

const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
const list = createVirtualList({
  parent: renderer.root,
  count: 20,
  itemSize: 240,
  gap: 24,
  viewport: 1920,
  animator: createAnimator(renderer),
  create: (i) => renderer.createNode({ w: 240, h: 360, color: 0x202030ff, text: String(i) }),
});
list.scrollTo(5);
