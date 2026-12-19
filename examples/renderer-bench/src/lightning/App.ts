// The home screen (src/data.ts) directly on @lightningjs/renderer 3 (WebGL, MSDF text, Rounded /
// RoundedWithBorder / RoundedWithBorderAndShadow shaders), with the same layout, images, scroll
// curves and focus moves as src/viestack/App.tsx and src/solidtv/App.tsx.
import type { CoreShaderNode, INode, ITextNode, RendererMain } from "@lightningjs/renderer";
import { focusCallback } from "../bench";
import {
  CARD,
  COLORS,
  FOCUS_SCALE,
  FONT,
  HERO,
  NAV,
  PAD,
  RAILS,
  RAILS_Y,
  RAIL_HEIGHT,
  STAGE,
  pageOffset,
  railOffset,
  type Item,
  type Rail as RailData,
} from "../data";
import { animateTo, hex } from "./util";

const C = {
  bg: hex(COLORS.bg),
  card: hex(COLORS.card),
  text: hex(COLORS.text),
  muted: hex(COLORS.muted),
  accent: hex(COLORS.accent),
  ring: hex(COLORS.ring),
  white: 0xffffffff,
  black: 0x000000ff,
};

interface FocusTarget {
  setFocused(on: boolean): void;
}

function createCard(renderer: RendererMain, parent: INode, item: Item, index: number, rail: number): FocusTarget {
  const x = index * (CARD.width + CARD.gap);
  const wrap = renderer.createNode({
    parent,
    x,
    y: 0,
    w: FOCUS_SCALE ? CARD.width : 0,
    h: FOCUS_SCALE ? CARD.height + CARD.text : 0,
    color: 0,
  });
  // Placeholder card background, behind the poster.
  renderer.createNode({
    parent: wrap,
    w: CARD.width,
    h: CARD.height,
    color: C.card,
    shader: renderer.createShader("rounded", { radius: 12 }),
  });
  const baseShader = renderer.createShader("rounded", { radius: 12 });
  let focusShader: CoreShaderNode | null = null;
  const poster = renderer.createNode({
    parent: wrap,
    w: CARD.width,
    h: CARD.height,
    color: C.white,
    src: item.image,
    shader: baseShader,
  });
  const title = renderer.createTextNode({
    parent: wrap,
    y: CARD.height + 8,
    maxWidth: CARD.width,
    contain: "width",
    fontSize: 22,
    maxLines: 1,
    fontFamily: FONT,
    color: C.muted,
    text: item.title,
  });
  const onFocus = focusCallback(`${rail}:${index}`, (f: boolean) => {
    if (f && !focusShader) {
      focusShader = FOCUS_SCALE
        ? renderer.createShader("roundedWithBorderAndShadow", {
            radius: 12,
            "border-w": 4,
            "border-color": C.ring,
            "shadow-color": 0x000000cc,
            "shadow-blur": 24,
            "shadow-spread": 0,
            "shadow-x": 0,
            "shadow-y": 8,
          })
        : renderer.createShader("roundedWithBorder", {
            radius: 12,
            "border-w": 4,
            "border-color": C.ring,
          });
    }
    poster.shader = f && focusShader ? focusShader : baseShader;
    title.color = f ? C.text : C.muted;
    if (FOCUS_SCALE) animateTo(wrap, { scale: f ? CARD.scale : 1 }, 150);
  });
  return { setFocused: onFocus };
}

interface RailView {
  track: INode;
  cards: FocusTarget[];
  count: number;
}

function createRail(renderer: RendererMain, parent: INode, rail: RailData, index: number): RailView {
  // Explicit width/height on each row lets Lightning cull off-screen rows as a unit.
  const wrap = renderer.createNode({
    parent,
    y: RAILS_Y + index * RAIL_HEIGHT,
    w: STAGE.width,
    h: RAIL_HEIGHT,
    color: 0,
  });
  renderer.createTextNode({
    parent: wrap,
    x: PAD,
    fontSize: 32,
    fontFamily: FONT,
    color: C.text,
    text: rail.title,
  });
  // w/h 0 so the track inherits its row's renderState and is never culled as x scrolls left.
  const track = renderer.createNode({
    parent: wrap,
    x: PAD,
    y: 52,
    color: 0,
  });
  const cards = rail.items.map((item, i) => createCard(renderer, track, item, i, index));
  return { track, cards, count: rail.items.length };
}

function createButton(
  renderer: RendererMain,
  parent: INode,
  x: number,
  width: number,
  label: string,
  primary: boolean,
): FocusTarget {
  const bg = renderer.createNode({
    parent,
    x,
    w: width,
    h: 64,
    color: primary ? C.accent : 0xffffff33,
    shader: renderer.createShader("rounded", { radius: 32 }),
  });
  const text: ITextNode = renderer.createTextNode({
    parent: bg,
    x: 36,
    y: 16,
    fontSize: 28,
    fontFamily: FONT,
    color: C.white,
    text: label,
  });
  const onFocus = focusCallback(`hero:${label}`, (f: boolean) => {
    bg.color = f ? C.white : primary ? C.accent : 0xffffff33;
    text.color = f ? C.black : C.white;
  });
  return { setFocused: onFocus };
}

export function mountHome(renderer: RendererMain): void {
  // Compile the focus card's border shader up front instead of on the first ArrowDown key.
  renderer.createShader(FOCUS_SCALE ? "roundedWithBorderAndShadow" : "roundedWithBorder", { radius: 12 });
  const root = renderer.root;
  // w/h 0 so the scrolling page inherits root's InViewport state and never culls rows below 1080 px.
  const page = renderer.createNode({ parent: root, color: 0 });

  // Hero section.
  const hero = renderer.createNode({ parent: page, w: STAGE.width, h: RAILS_Y, color: 0 });
  renderer.createNode({ parent: hero, w: STAGE.width, h: HERO.height, color: C.white, src: HERO.image });
  renderer.createNode({
    parent: hero,
    w: STAGE.width,
    h: HERO.height,
    colorTop: 0x0b0b0f00,
    colorBottom: C.bg,
  });
  renderer.createNode({
    parent: hero,
    w: 1100,
    h: HERO.height,
    colorLeft: 0x0b0b0fe6,
    colorRight: 0x0b0b0f00,
  });
  renderer.createTextNode({
    parent: hero,
    x: PAD,
    y: 170,
    fontSize: 72,
    fontFamily: FONT,
    color: C.text,
    text: HERO.title,
  });
  renderer.createTextNode({
    parent: hero,
    x: PAD,
    y: 270,
    maxWidth: 820,
    contain: "width",
    fontSize: 28,
    lineHeight: 40,
    maxLines: 3,
    fontFamily: FONT,
    color: C.muted,
    text: HERO.description,
  });
  const buttonsRow = renderer.createNode({ parent: hero, x: PAD, y: 420, color: 0 });
  const heroButtons = [
    createButton(renderer, buttonsRow, 0, 150, "Play", true),
    createButton(renderer, buttonsRow, 150 + 24, 220, "More info", false),
  ];

  // 6 rails of 20 cards.
  const rails = RAILS.map((rail, i) => createRail(renderer, page, rail, i));

  // Fixed top nav bar.
  const nav = renderer.createNode({
    parent: root,
    w: STAGE.width,
    h: 96,
    colorTop: 0x0b0b0fcc,
    colorBottom: 0x0b0b0f00,
  });
  renderer.createTextNode({
    parent: nav,
    x: PAD,
    y: 26,
    fontSize: 36,
    fontFamily: FONT,
    color: C.accent,
    text: "STACK TV",
  });
  // Approximate horizontal offsets matching flex gap=40 at 28 px Roboto.
  const navOffsets = [0, 116, 246, 364, 460];
  NAV.forEach((label, i) => {
    renderer.createTextNode({
      parent: nav,
      x: 360 + (navOffsets[i] ?? i * 120),
      y: 28,
      fontSize: 28,
      fontFamily: FONT,
      color: i === 0 ? C.text : C.muted,
      text: label,
    });
  });

  // Focus state: row -1 is the hero buttons, 0..RAILS.length-1 are the rails.
  let row = -1;
  let heroBtn = 0;
  const railSel = RAILS.map(() => 0);

  const current = (): FocusTarget => (row < 0 ? heroButtons[heroBtn]! : rails[row]!.cards[railSel[row]!]!);
  const scrollPage = focusCallback("", () => animateTo(page, { y: -pageOffset(row) }, 300));
  const scrollRail = focusCallback("", () => {
    const r = rails[row]!;
    animateTo(r.track, { x: PAD - railOffset(railSel[row]!, r.count) }, 250);
  });

  // Initial focus on Play.
  current().setFocused(true);

  const onKeyDown = (e: KeyboardEvent) => {
    const code = e.keyCode;
    const key =
      e.key === "ArrowLeft" || code === 37
        ? "left"
        : e.key === "ArrowRight" || code === 39
          ? "right"
          : e.key === "ArrowUp" || code === 38
            ? "up"
            : e.key === "ArrowDown" || code === 40
              ? "down"
              : "";
    if (!key) return;
    if (key === "left") {
      if (row < 0) {
        if (heroBtn === 0) return;
        current().setFocused(false);
        heroBtn--;
        current().setFocused(true);
      } else {
        if ((railSel[row] || 0) === 0) return;
        current().setFocused(false);
        railSel[row]!--;
        current().setFocused(true);
        scrollRail();
      }
      e.preventDefault();
    } else if (key === "right") {
      if (row < 0) {
        if (heroBtn >= heroButtons.length - 1) return;
        current().setFocused(false);
        heroBtn++;
        current().setFocused(true);
      } else {
        if (railSel[row]! >= rails[row]!.count - 1) return;
        current().setFocused(false);
        railSel[row]!++;
        current().setFocused(true);
        scrollRail();
      }
      e.preventDefault();
    } else if (key === "down") {
      if (row >= rails.length - 1) return;
      current().setFocused(false);
      row++;
      current().setFocused(true);
      scrollPage();
      e.preventDefault();
    } else if (key === "up") {
      if (row < 0) return;
      current().setFocused(false);
      row--;
      current().setFocused(true);
      scrollPage();
      e.preventDefault();
    }
  };
  addEventListener("keydown", onKeyDown);
}
