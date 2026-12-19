// @js-stack/renderer/image-url: images at the size they are drawn, from a resizing server.
//   import { createImageUrlDecoder } from "@js-stack/renderer/image-url";
//   createRenderer({ imageDecoder: createImageUrlDecoder((src, w, h) => `${src}?w=${w}&h=${h}`) });
import { createImageDecoder, type ImageDecoder } from "./images";

/**
 * The renderer's image decoder (`imageDecoder` option), loading each image from
 * `imageUrl(src, w, h)`: `w` x `h` is the size it is decoded at, in canvas pixels (the node's size,
 * or the bigger size of a node drawn scaled up, such as a focused card; 0 with
 * `resizeImages: false`). The renderer keys its textures by `src` and size, so only where the bytes
 * come from changes. `worker` is the renderer's `imageWorker` (default `true`).
 */
export function createImageUrlDecoder(
  imageUrl: (src: string, w: number, h: number) => string,
  worker = true,
): ImageDecoder {
  const d = createImageDecoder(worker);
  return {
    get worker() {
      return d.worker;
    },
    decode: (src, w, h, _fit, band) => d.decode(imageUrl(src, w, h), w, h, 0, band),
    destroy: () => d.destroy(),
  };
}
