// Which images the pages draw: ?images=generated (the default: the PNGs of scripts/images.mjs and
// scripts/mixed-images.mjs), ?images=real (movie posters and backdrops as JPEG from the TMDB image
// CDN, at the size nearest to the drawn one) or ?images=real-local (the same JPEGs from public/tmdb/,
// downloaded by `node scripts/tmdb.mjs download`, so the network is left out). The paths are a
// fixed list in tmdb-images.json (scripts/tmdb.mjs collect). Images keep their own shape only
// where the box has it: a 16:9 backdrop drawn in a 1280x480 banner or the 1920x600 hero is
// stretched (the cost is the same).
import TMDB from "./tmdb-images.json";

export type ImageMode = "generated" | "real" | "real-local";

const value = new URLSearchParams(location.search).get("images");
/** The page's image mode. */
export const IMAGES: ImageMode = value === "real" || value === "real-local" ? value : "generated";

const base = IMAGES === "real" ? "https://image.tmdb.org/t/p/" : "./tmdb/";

/** What an image is drawn as: a poster (2:3), a wide picture (16:9) or a banner/hero. */
export type Use = "poster" | "featured" | "wide" | "thumb" | "banner" | "hero";

// TMDB sizes close to the drawn size: posters 240x360 (w342), featured 360x540 (w500), wide cards
// 400x225 (w780), thumbnails and grid tiles 213x120 and 240x135 (w300), banners 1280x480 and the
// hero 1920x600 (w1280).
const SIZE: Record<Use, string> = {
  poster: "w342",
  featured: "w500",
  wide: "w780",
  thumb: "w300",
  banner: "w1280",
  hero: "w1280",
};

/** The URL of image `n` drawn as `use`. */
export function image(use: Use, n: number): string {
  if (IMAGES === "generated") {
    if (use === "poster" || use === "featured") return `./img/poster-${n % 120}.png`;
    if (use === "banner") return `./img/banner-${n % 8}.png`;
    if (use === "hero") return "./img/hero.png";
    return `./img/wide-${n % 60}.png`;
  }
  const poster = use === "poster" || use === "featured";
  const list = poster ? TMDB.posters : TMDB.backdrops;
  return base + SIZE[use] + list[n % list.length];
}
