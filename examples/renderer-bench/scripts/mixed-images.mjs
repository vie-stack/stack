// Writes the mixed scene's extra placeholder images to public/img (git-ignored), next to the
// posters of scripts/images.mjs (which it runs first): 60 wide 16:9 images of 640x360 (wide
// cards, list thumbnails and grid tiles, drawn at 400x225 and smaller) and 8 banners of 1280x480
// (drawn at their own size). Featured rails draw the 360x540 posters at 360x540.
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { png } from "./images.mjs";

const out = fileURLToPath(new URL("../public/img/", import.meta.url));
export const WIDE = 60;
export const BANNERS = 8;

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

// A gradient, a disc and diagonal stripes that differ per image, so each is its own texture.
function picture(i, w, h, hue) {
  const cx = w * (0.25 + ((i * 13) % 50) / 100);
  const cy = h * (0.3 + ((i * 7) % 40) / 100);
  const rad = h * (0.2 + ((i * 3) % 20) / 100);
  return png(w, h, (x, y) => {
    let [r, g, b] = hsl(hue, 0.5, 0.15 + 0.3 * (x / w) * (1 - y / h));
    const d = Math.hypot(x - cx, y - cy);
    if (d < rad) [r, g, b] = hsl((hue + 150) % 360, 0.6, 0.4 + 0.25 * (1 - d / rad));
    if ((x * 2 + y + i * 11) % 120 < 8) [r, g, b] = [r + 28, g + 28, b + 28].map((v) => Math.min(255, v));
    return [r, g, b];
  });
}

if (!existsSync(out + `banner-${BANNERS - 1}.png`)) {
  for (let i = 0; i < WIDE; i++) writeFileSync(out + `wide-${i}.png`, picture(i, 640, 360, (i * 61) % 360));
  for (let i = 0; i < BANNERS; i++) writeFileSync(out + `banner-${i}.png`, picture(i, 1280, 480, (i * 97 + 200) % 360));
  console.log(`Mixed scene images written to ${out}`);
}
