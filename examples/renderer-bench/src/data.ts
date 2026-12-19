// The scene both apps draw: an OTT home screen of 1920x1080. A hero banner, a top nav, and 6 rails
// of 20 cards (a 240x360 poster and a title). Sizes are shared so both apps place things alike.
// The images come from ./images.ts (?images=generated, real or real-local).

import { image } from "./images";

export interface Item {
  id: number;
  title: string;
  image: string;
}

export interface Rail {
  title: string;
  items: Item[];
}

export const STAGE = { width: 1920, height: 1080 };
export const HERO = {
  height: 600,
  image: image("hero", 0),
  title: "The Long Night",
  description:
    "A lighthouse keeper on a remote island finds a radio that picks up voices from the future. To save the mainland she has to decide which of them to believe, before the storm closes the only way back.",
};
export const NAV = ["Home", "Movies", "Series", "Kids", "Search"];
/**
 * The focused card's look: a border and its title's color, and no scale (the default focus style).
 * `?scale` brings back the earlier one, scaled 1.08 with a shadow (the renderer results in the
 * README were measured with it).
 */
export const FOCUS_SCALE = typeof location !== "undefined" && /[?&]scale(&|=|$)/.test(location.search);
export const CARD = { width: 240, height: 360, gap: 24, text: 36, scale: FOCUS_SCALE ? 1.08 : 1 };
/** Left space of the rails. */
export const PAD = 64;
/** Height of one rail: its title, the cards, their titles, and the space under it. */
export const RAIL_HEIGHT = 470;
/** Where the first rail starts on the page. */
export const RAILS_Y = 640;
/** The y the page puts the focused rail at when it scrolls. */
export const SCROLL_TOP = 120;
export const COLORS = {
  bg: "#0b0b0fff",
  card: "#24242eff",
  text: "#e8e8ecff",
  muted: "#a0a0b0ff",
  accent: "#e50914ff",
  ring: "#ffffffff",
};
export const FONT = "Roboto";

const WORDS = [
  "Night",
  "River",
  "Echo",
  "Signal",
  "Harbor",
  "Ember",
  "Atlas",
  "Glass",
  "Winter",
  "Orbit",
  "Summit",
  "Hollow",
  "Drift",
  "Cipher",
  "Lantern",
  "Meridian",
  "Static",
  "Northern",
  "Paper",
  "Iron",
];
const TITLES = ["Trending now", "Continue watching", "New releases", "Action and adventure", "Comedy", "Documentaries"];

export const RAILS: Rail[] = TITLES.map((title, r) => ({
  title,
  items: Array.from({ length: 20 }, (_, i) => {
    const id = r * 20 + i;
    return {
      id,
      title: `${WORDS[(id * 7) % 20]} ${WORDS[(id * 3 + 5) % 20]} ${id + 1}`,
      image: image("poster", id),
    };
  }),
}));

/** The page offset that shows rail `index` (-1: the hero), as both apps scroll it. */
export function pageOffset(index: number): number {
  if (index < 0) return 0;
  const max = RAILS_Y + RAILS.length * RAIL_HEIGHT - STAGE.height;
  return Math.max(0, Math.min(max, RAILS_Y + index * RAIL_HEIGHT - SCROLL_TOP));
}

/** The rail offset that shows card `index` at the left (clamped at the end), as both apps scroll it. */
export function railOffset(index: number, count: number): number {
  const step = CARD.width + CARD.gap;
  const max = Math.max(0, PAD * 2 + count * step - CARD.gap - STAGE.width);
  return Math.max(0, Math.min(max, index * step));
}
