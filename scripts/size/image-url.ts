// vs: plain-renderer
// Images loaded at their drawn size from a resizing server, on top of the plain renderer.
import { createRenderer } from "@js-stack/renderer";
import { createImageUrlDecoder } from "@js-stack/renderer/image-url";

const renderer = createRenderer({
  target: document.body,
  imageDecoder: createImageUrlDecoder((src, w, h) => `${src}?w=${w}&h=${h}`),
});
renderer.root.insert(renderer.createNode({ x: 64, y: 64, w: 240, h: 360, src: "poster.jpg" }));
