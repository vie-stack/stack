// vs: plain-renderer
// A virtual rail that scrolls at a constant speed (a glide, no animator) on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createGlide } from "@js-stack/renderer/glide";
import { createVirtualList } from "@js-stack/renderer/virtual";

const renderer = createRenderer({ target: document.body });
const list = createVirtualList({
  parent: renderer.root,
  count: 20,
  itemSize: 240,
  gap: 24,
  viewport: 1920,
  animator: createGlide(renderer, { speed: 1200 }),
  create: (i) => renderer.createNode({ w: 240, h: 360, color: 0x202030ff, text: String(i) }),
});
list.scrollTo(5);
