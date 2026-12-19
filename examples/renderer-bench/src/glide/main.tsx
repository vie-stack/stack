/** @jsxImportSource @js-stack/renderer/solid */
// The glide test page (glide.html): rows of several layouts, one under the other, to try
// @js-stack/renderer/glide with a remote. Every row scrolls with the mode picked in the top bar
// (or with the color and number keys): the 250 ms ease, a glide at 1500, 2500 or 4000 px/s, or a
// glide whose speed this page raises with the distance left ("catch-up", built here on
// `glide.speed` only). The overlay shows the mode and the drawn frames per second.
//
// ?images=real-local (the default: public/tmdb/, `pnpm --filter example-renderer-bench tmdb
// download`), real or generated; ?mode=eased|g1500|g2500|g4000|catchup (default g2500).
// window.__glide.check() holds the arrows on every layout in every mode and returns what it saw
// (scripts/glide.mjs runs it in headless Chrome).
import { For, createSignal, onCleanup } from "solid-js";
import { Node, createRenderer } from "@js-stack/renderer";
import { createAnimator, type ScrollAnimator } from "@js-stack/renderer/animation";
import { createGlide, type Glide } from "@js-stack/renderer/glide";
import { liveRect, render } from "@js-stack/renderer/solid";
import { Column, Grid, Row } from "@js-stack/renderer/solid/nav";
import { createFocusEngine, type FocusNode, type KeyLike } from "@vie-stack/focus";
import TMDB from "../tmdb-images.json";
import { COLORS, FONT, STAGE } from "../data";

const params = new URLSearchParams(location.search);

// Images: the bench's movie images from public/tmdb/ unless ?images says otherwise.
type Use = "poster" | "wide" | "thumb" | "banner";
const IMAGES = params.get("images") || "real-local";
const SIZE: Record<Use, string> = { poster: "w342", wide: "w780", thumb: "w300", banner: "w1280" };
function image(use: Use, n: number): string {
  if (IMAGES === "generated")
    return use === "poster"
      ? `./img/poster-${n % 120}.png`
      : use === "banner"
        ? `./img/banner-${n % 8}.png`
        : `./img/wide-${n % 60}.png`;
  const list = use === "poster" ? TMDB.posters : TMDB.backdrops;
  return (IMAGES === "real" ? "https://image.tmdb.org/t/p/" : "./tmdb/") + SIZE[use] + list[n % list.length];
}

// Modes.
interface Mode {
  id: string;
  label: string;
  /** Glide speed in px/s (the starting speed of catch-up); 0: the ease. */
  speed: number;
}
const MODES: Mode[] = [
  { id: "eased", label: "Eased 250 ms", speed: 0 },
  { id: "g1500", label: "Glide 1500", speed: 1500 },
  { id: "g2500", label: "Glide 2500", speed: 2500 },
  { id: "g4000", label: "Glide 4000", speed: 4000 },
  { id: "catchup", label: "Glide catch-up", speed: 1500 },
];
const CATCHUP = MODES.length - 1;
const start = MODES.findIndex((m) => m.id === params.get("mode"));
const [modeIndex, setModeIndex] = createSignal(start >= 0 ? start : 2);

const renderer = createRenderer({
  target: document.getElementById("app")!,
  width: STAGE.width,
  height: STAGE.height,
  clearColor: COLORS.bg,
});
const animator = createAnimator(renderer);
const focus = createFocusEngine();

// One glide per scrolled node (its speed is its own in catch-up mode).
const glides = new Map<Node, Glide>();
const glideOf = (node: Node): Glide => {
  let g = glides.get(node);
  if (!g) glides.set(node, (g = createGlide(renderer, { speed: 2500 })));
  return g;
};

// Catch-up: each frame, a moving node's speed is the speed of the keys (the distance between its
// last two targets over the time between them) times the distance left in those steps, times
// CATCH (2.5), and at least the mode's speed. While a key is held the node settles about 1/CATCH of
// a step behind its target; once the keys stop, the distance left shrinks and the speed falls back to the
// mode's speed, which ends the motion linearly.
interface Keys {
  target: number;
  time: number;
  step: number;
  /** px/s of the targets; 0 after a pause of 500 ms (a tap). */
  rate: number;
}
const keys = new Map<Node, Keys>();
const left = (g: Glide, node: Node) =>
  Math.max(Math.abs(g.target(node, "x") - node.x), Math.abs(g.target(node, "y") - node.y));
// ?catch=<factor> to try another (default 2.5).
const CATCH = Number(params.get("catch")) || 2.5;
let catching = false;
function catchUp(): boolean {
  let any = false;
  glides.forEach((g, node) => {
    if (!g.running) return;
    any = true;
    const k = keys.get(node);
    const d = left(g, node);
    const base = MODES[CATCHUP]!.speed;
    g.speed = k && k.rate && k.step ? Math.max(base, (CATCH * k.rate * d) / k.step) : base;
  });
  catching = any;
  return any;
}
function noteTarget(node: Node, to: Partial<Record<string, number>>): void {
  const target = to.x !== undefined ? to.x : to.y !== undefined ? to.y : 0;
  const now = performance.now();
  const k = keys.get(node);
  if (!k) {
    keys.set(node, { target, time: now, step: 0, rate: 0 });
    return;
  }
  const dt = now - k.time;
  const step = Math.abs(target - k.target);
  if (step) {
    k.rate = dt < 500 ? (1000 * step) / Math.max(dt, 16) : 0;
    k.step = step;
  }
  k.target = target;
  k.time = now;
}

// What the rows, grid and column scroll with: the mode's animator.
const moved = new Set<Node>();
const scroller: ScrollAnimator = {
  tween(node, to, options) {
    moved.add(node);
    const mode = MODES[modeIndex()]!;
    if (!mode.speed) return animator.tween(node, to, options);
    const g = glideOf(node);
    if (modeIndex() === CATCHUP) {
      noteTarget(node, to as Record<string, number>);
      if (!catching) {
        catching = true;
        // Before the glide's own ticker, so the speed is set before its step.
        renderer.addTicker(catchUp);
      }
    } else g.speed = mode.speed;
    return g.tween(node, to, options);
  },
  stop(node, prop) {
    animator.stop(node, prop);
    const g = glides.get(node);
    if (g) g.stop(node, prop);
  },
  target(node, prop) {
    const g = glides.get(node);
    return g && g.running ? g.target(node, prop) : animator.target(node, prop);
  },
};
const moving = () => {
  let n = animator.running;
  glides.forEach((g) => (n += g.running));
  return n > 0;
};

function setMode(i: number): void {
  if (i === modeIndex()) return;
  // Finish what moves where it is: the next key starts with the new mode.
  moved.forEach((n) => scroller.stop(n));
  keys.clear();
  setModeIndex(i);
  resetCounters();
}

// The overlay: drawn frames per second, and frames that came more than 25 ms after the one before
// (while drawing continuously) since the mode changed.
const [fps, setFps] = createSignal("idle");
const [slow, setSlow] = createSignal(0);
let drawn = 0;
let lastFrame = 0;
let slowCount = 0;
function resetCounters(): void {
  slowCount = 0;
  setSlow(0);
}
renderer.onFrame(() => {
  const t = performance.now();
  if (lastFrame && t - lastFrame < 100 && t - lastFrame > 25) slowCount++;
  lastFrame = t;
  drawn++;
});
setInterval(() => {
  setFps(drawn ? `${drawn * 2} fps` : "idle");
  drawn = 0;
  setSlow(slowCount);
}, 500);

// Layouts.
interface Section {
  id: string;
  title: string;
  kind: "row" | "grid" | "column";
  w: number;
  h: number;
  gap: number;
  count: number;
  use: Use;
  caption: number;
  radius: number;
  virtual?: boolean;
  /** Grid: columns and the rows shown; column: the items shown. */
  columns?: number;
  shown?: number;
}
const SECTIONS: Section[] = [
  {
    id: "posters",
    title: "Posters",
    kind: "row",
    w: 240,
    h: 360,
    gap: 24,
    count: 30,
    use: "poster",
    caption: 44,
    radius: 12,
  },
  {
    id: "landscape",
    title: "Landscape 16:9",
    kind: "row",
    w: 400,
    h: 225,
    gap: 24,
    count: 30,
    use: "wide",
    caption: 44,
    radius: 12,
  },
  {
    id: "banners",
    title: "Banners",
    kind: "row",
    w: 1280,
    h: 480,
    gap: 32,
    count: 8,
    use: "banner",
    caption: 0,
    radius: 16,
  },
  {
    id: "circles",
    title: "Circles",
    kind: "row",
    w: 150,
    h: 150,
    gap: 28,
    count: 40,
    use: "thumb",
    caption: 40,
    radius: 75,
  },
  {
    id: "long",
    title: "Long virtual rail (200)",
    kind: "row",
    w: 260,
    h: 146,
    gap: 20,
    count: 200,
    use: "thumb",
    caption: 40,
    radius: 10,
    virtual: true,
  },
  {
    id: "grid",
    title: "Grid 6 x 8",
    kind: "grid",
    w: 240,
    h: 135,
    gap: 24,
    count: 48,
    use: "thumb",
    caption: 40,
    radius: 10,
    columns: 6,
    shown: 2,
  },
  {
    id: "column",
    title: "Column (20)",
    kind: "column",
    w: 1100,
    h: 100,
    gap: 16,
    count: 20,
    use: "thumb",
    caption: 0,
    radius: 10,
    shown: 4,
  },
];
const PAD = 96;
const TITLE = 56;
const BAR = 150;
const RING = 4;
// The size of each section's list (the visible part) and where it is on the page.
const viewW = (s: Section) =>
  s.kind === "row" ? STAGE.width : s.kind === "grid" ? s.columns! * (s.w + s.gap) - s.gap : s.w;
const viewH = (s: Section) =>
  s.kind === "row"
    ? s.h + s.caption
    : s.kind === "grid"
      ? s.shown! * (s.h + s.caption + s.gap) - s.gap
      : s.shown! * (s.h + s.gap) - s.gap;
const tops: number[] = [];
{
  let y = 0;
  for (const s of SECTIONS) {
    tops.push(y);
    y += TITLE + viewH(s) + 2 * RING + 48;
  }
}

// Images that have not loaded yet, by section: a visible one is a blank card.
const images: Set<Node>[] = SECTIONS.map(() => new Set());
const loaded = new WeakSet<Node>();
const sectionNodes: Node[] = [];
const groups: (FocusNode | undefined)[] = [];
// The item a section focused last (index), for the overlay.
const [where, setWhere] = createSignal("");

function Card(props: { s: Section; si: number; index: number }) {
  const s = props.s;
  const [on, setOn] = createSignal(false);
  const track = (n: Node) => {
    images[props.si]!.add(n);
    onCleanup(() => images[props.si]!.delete(n));
  };
  const n = props.index + props.si * 37;
  return (
    <view
      w={s.w}
      h={s.h + s.caption}
      focusable
      focusOrder={props.index}
      autofocus={props.si === 0 && props.index === 0}
      onFocusChange={(f) => {
        setOn(f);
        if (f) setWhere(`${s.title} ${props.index + 1}/${s.count}`);
      }}
    >
      <view
        x={-RING}
        y={-RING}
        w={s.w + 2 * RING}
        h={s.h + 2 * RING}
        radius={s.radius + RING}
        color={COLORS.ring}
        alpha={on() ? 1 : 0}
      />
      <view
        ref={track}
        w={s.w}
        h={s.h}
        radius={s.radius}
        color={COLORS.card}
        src={image(s.use, n)}
        onLoad={(node) => loaded.add(node)}
      />
      {s.caption ? (
        <text
          x={s.radius > 40 ? 0 : 4}
          y={s.h + 10}
          w={s.w}
          fontSize={22}
          maxLines={1}
          fontFamily={FONT}
          color={on() ? COLORS.text : COLORS.muted}
        >
          {`${s.title.split(" ")[0]} ${props.index + 1}`}
        </text>
      ) : null}
    </view>
  );
}

function ListItem(props: { s: Section; si: number; index: number }) {
  const s = props.s;
  const [on, setOn] = createSignal(false);
  const track = (n: Node) => {
    images[props.si]!.add(n);
    onCleanup(() => images[props.si]!.delete(n));
  };
  return (
    <view
      w={s.w}
      h={s.h}
      focusable
      focusOrder={props.index}
      onFocusChange={(f) => {
        setOn(f);
        if (f) setWhere(`${s.title} ${props.index + 1}/${s.count}`);
      }}
    >
      <view w={s.w} h={s.h} radius={s.radius} color={on() ? "#3a3a4aff" : COLORS.card} />
      <view
        ref={track}
        w={178}
        h={s.h}
        radius={s.radius}
        color={COLORS.card}
        src={image("thumb", props.index + 11)}
        onLoad={(node) => loaded.add(node)}
      />
      <text x={210} y={32} fontSize={30} fontFamily={FONT} color={on() ? COLORS.text : COLORS.muted}>
        {`Item ${props.index + 1}`}
      </text>
    </view>
  );
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function Layout(props: { s: Section; si: number; page: () => Node }) {
  const s = props.s;
  const si = props.si;
  const enter = (within: boolean) => {
    if (within) animator.tween(props.page(), { y: BAR - tops[si]! }, { duration: 300 });
  };
  const ref = (g: FocusNode) => (groups[si] = g);
  const list =
    s.kind === "row" ? (
      s.virtual ? (
        <Row
          y={TITLE + RING}
          w={STAGE.width}
          h={s.h + s.caption}
          gap={s.gap}
          padding={PAD}
          animator={scroller}
          count={s.count}
          itemSize={s.w}
          render={(i) => <Card s={s} si={si} index={i} />}
          onWithinChange={enter}
          focusRef={ref}
        />
      ) : (
        <Row
          y={TITLE + RING}
          w={STAGE.width}
          h={s.h + s.caption}
          gap={s.gap}
          padding={PAD}
          animator={scroller}
          onWithinChange={enter}
          focusRef={ref}
        >
          <For each={range(s.count)}>{(i) => <Card s={s} si={si} index={i} />}</For>
        </Row>
      )
    ) : s.kind === "grid" ? (
      <Grid
        x={PAD - RING}
        y={TITLE}
        w={viewW(s) + 2 * RING}
        h={viewH(s) + 2 * RING}
        clip
        padding={RING}
        columns={s.columns!}
        itemWidth={s.w}
        itemHeight={s.h + s.caption}
        gap={s.gap}
        scroll="edge"
        animator={scroller}
        onWithinChange={enter}
        focusRef={ref}
      >
        <For each={range(s.count)}>{(i) => <Card s={s} si={si} index={i} />}</For>
      </Grid>
    ) : (
      <Column
        x={PAD - RING}
        y={TITLE}
        w={s.w + 2 * RING}
        h={viewH(s) + 2 * RING}
        clip
        padding={RING}
        gap={s.gap}
        scroll="edge"
        leave
        animator={scroller}
        onWithinChange={enter}
        focusRef={ref}
      >
        <For each={range(s.count)}>{(i) => <ListItem s={s} si={si} index={i} />}</For>
      </Column>
    );
  return (
    <view ref={(n: Node) => (sectionNodes[si] = n)} y={tops[si]}>
      <text x={PAD} y={8} fontSize={32} fontFamily={FONT} color={COLORS.text}>
        {s.title}
      </text>
      {list}
    </view>
  );
}

function ModeButton(props: { i: number }) {
  const [on, setOn] = createSignal(false);
  const active = () => modeIndex() === props.i;
  return (
    <view
      w={260}
      h={60}
      focusable
      focusOrder={props.i}
      onFocusChange={(f) => setOn(f)}
      onAction={(a) => {
        if (a !== "enter") return false;
        setMode(props.i);
        return true;
      }}
    >
      <view
        x={-RING}
        y={-RING}
        w={260 + 2 * RING}
        h={60 + 2 * RING}
        radius={30 + RING}
        color={COLORS.ring}
        alpha={on() ? 1 : 0}
      />
      <view w={260} h={60} radius={30} color={active() ? COLORS.accent : "#2a2a36ff"} />
      <text x={24} y={15} fontSize={26} fontFamily={FONT} color={COLORS.text}>
        {`${props.i + 1}  ${MODES[props.i]!.label}`}
      </text>
    </view>
  );
}

function App() {
  let page!: Node;
  return (
    <view w={STAGE.width} h={STAGE.height} focusGroup={{ topology: "column" }}>
      <view ref={page} layer y={BAR} focusGroup={{ topology: "column", memory: true }} focusOrder={1}>
        <For each={SECTIONS}>{(s, i) => <Layout s={s} si={i()} page={() => page} />}</For>
      </view>
      {/* The top bar, drawn over the page. */}
      <view w={STAGE.width} h={BAR - 16} color="#0b0b0fee" />
      <view focusGroup={{ topology: "column" }} focusOrder={0}>
        <Row x={PAD - 8} y={20} w={1400} h={60} gap={16}>
          <For each={range(MODES.length)}>{(i) => <ModeButton i={i} />}</For>
        </Row>
      </view>
      <text x={PAD} y={94} fontSize={22} fontFamily={FONT} color={COLORS.muted}>
        Up to this bar, OK picks · 1-5 pick · Red eased · Green glide 1500/2500/4000 · Yellow catch-up · Blue next mode
      </text>
      <view x={1460} y={20} w={420} h={96} radius={12} color="#000000cc">
        <text x={16} y={10} fontSize={28} fontFamily={FONT} color={COLORS.text}>
          {`${MODES[modeIndex()]!.label}`}
        </text>
        <text x={16} y={52} fontSize={22} fontFamily={FONT} color={COLORS.muted}>
          {`${fps()} · ${slow()} slow · ${where()}`}
        </text>
      </view>
    </view>
  );
}

// Keys: the color and number keys pick a mode, the rest go to the focus engine.
function handleKey(e: KeyLike & { repeat?: boolean }): boolean {
  const code = e.keyCode || 0;
  if (code === 403) setMode(0);
  else if (code === 404) setMode(modeIndex() >= 1 && modeIndex() <= 2 ? modeIndex() + 1 : 1);
  else if (code === 405) setMode(CATCHUP);
  else if (code === 406) setMode((modeIndex() + 1) % MODES.length);
  else if (code >= 49 && code < 49 + MODES.length) setMode(code - 49);
  else return !!focus.handleKey(e);
  return true;
}
addEventListener("keydown", (e) => {
  if (handleKey(e)) e.preventDefault();
});
// Packaged TV apps get the color and number keys only once they ask for them.
try {
  const tizen = (window as unknown as { tizen?: { tvinputdevice: { registerKey(k: string): void } } }).tizen;
  if (tizen)
    ["ColorF0Red", "ColorF1Green", "ColorF2Yellow", "ColorF3Blue", "1", "2", "3", "4", "5"].forEach((k) =>
      tizen.tvinputdevice.registerKey(k),
    );
} catch {
  // Not a TV, or the key is taken: the top bar still works.
}

// The self-check: holds the arrows on each layout in each mode and records, per hold, how far the
// focused card went out of its layout's visible area, whether it left it, how long the layout kept
// moving after the last key, how far behind it was when the keys stopped (in items), blank cards
// (images on the screen not loaded yet), and the frame rate.
interface Hold {
  layout: string;
  mode: string;
  key: string;
  presses: number;
  moves: number;
  outPx: number;
  outFrames: number;
  goneFrames: number;
  behindItems: number;
  afterMs: number;
  blankFrames: number;
  blankMax: number;
  fps: number;
  slow: number;
  worstMs: number;
  /** Focus left the layout during the hold (its frames there are not counted as out). */
  left: boolean;
}
const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const KEYS: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };

function visibleArea(si: number): { x: number; y: number; w: number; h: number } {
  const s = SECTIONS[si]!;
  const r = liveRect(sectionNodes[si]!);
  if (s.kind === "row") return { x: 0, y: 0, w: STAGE.width, h: STAGE.height };
  // The clip of the grid or column (its items start at its left edge, inside the ring's margin).
  return { x: r.x + PAD - RING, y: r.y + TITLE, w: viewW(s) + 2 * RING, h: viewH(s) + 2 * RING };
}
async function settle(): Promise<void> {
  let still = 0;
  for (let i = 0; i < 600 && still < 3; i++) {
    await frame();
    still = moving() ? 0 : still + 1;
  }
}
async function hold(si: number, key: string, ms: number, repeat: number): Promise<Hold> {
  const s = SECTIONS[si]!;
  const step = s.kind === "row" ? s.w + s.gap : s.kind === "grid" ? s.h + s.caption + s.gap : s.h + s.gap;
  const horizontal = s.kind === "row";
  const out: Hold = {
    layout: s.title,
    mode: MODES[modeIndex()]!.label,
    key,
    presses: 0,
    moves: 0,
    outPx: 0,
    outFrames: 0,
    goneFrames: 0,
    behindItems: 0,
    afterMs: 0,
    blankFrames: 0,
    blankMax: 0,
    fps: 0,
    slow: 0,
    worstMs: 0,
    left: false,
  };
  const first = focus.focused();
  let pressing = true;
  // The remote: a press, then repeats every `repeat` ms after 400 ms, for `ms`.
  const t0 = performance.now();
  const send = (repeated: boolean) => {
    if (!pressing) return;
    out.presses++;
    handleKey({ key, keyCode: KEYS[key], repeat: repeated });
    if (performance.now() - t0 + repeat < ms) setTimeout(() => send(true), repeated ? repeat : 400);
    else pressing = false;
  };
  send(false);
  let last = performance.now();
  let frames = 0;
  let releasedAt = 0;
  let atRelease = 0;
  let stopped = 0;
  let prev = NaN;
  for (let i = 0; i < 2000; i++) {
    const t = await frame();
    frames++;
    const gap = t - last;
    last = t;
    if (frames > 1) {
      if (gap > 25) out.slow++;
      if (gap > out.worstMs) out.worstMs = Math.round(gap);
    }
    const f = focus.focused();
    if (!f) break;
    // Only while focus is in this layout (a held Down leaves the grid for the column below).
    let inside = false;
    for (let k: Node | null = f.data as Node; k; k = k.parent) if (k === sectionNodes[si]) inside = true;
    if (!inside) out.left = true;
    const r = liveRect(f.data as Node);
    const a = visibleArea(si);
    const o = Math.max(a.x - r.x, r.x + r.w - (a.x + a.w), a.y - r.y, r.y + r.h - (a.y + a.h), 0);
    if (inside) {
      if (o > 0.5) out.outFrames++;
      if (o > out.outPx) out.outPx = Math.round(o);
      if (r.x + r.w <= a.x || r.x >= a.x + a.w || r.y + r.h <= a.y || r.y >= a.y + a.h) out.goneFrames++;
    }
    let blank = 0;
    images[si]!.forEach((n) => {
      if (loaded.has(n)) return;
      const b = liveRect(n);
      if (
        b.x < a.x + a.w &&
        b.x + b.w > a.x &&
        b.y < a.y + a.h &&
        b.y + b.h > a.y &&
        b.x < STAGE.width &&
        b.x + b.w > 0
      )
        blank++;
    });
    if (blank) out.blankFrames++;
    if (blank > out.blankMax) out.blankMax = blank;
    const pos = horizontal ? r.x : r.y;
    if (!pressing && !releasedAt) {
      releasedAt = t;
      atRelease = pos;
    }
    if (releasedAt) {
      if (pos !== prev || moving()) stopped = t;
      else if (t - stopped > 100 && !moving()) break;
    }
    prev = pos;
  }
  out.afterMs = Math.max(0, Math.round(stopped - releasedAt));
  const end = focus.focused();
  if (end) {
    const r = liveRect(end.data as Node);
    out.behindItems = Math.round((Math.abs((horizontal ? r.x : r.y) - atRelease) / step) * 100) / 100;
    out.moves = Math.abs(end.order - (first ? first.order : 0));
  }
  out.fps = Math.round((frames * 1000) / (last - t0));
  return out;
}

async function check(options: { hold?: number; repeat?: number; layouts?: string[]; modes?: string[] } = {}) {
  const ms = options.hold || 2500;
  const repeat = options.repeat || 100;
  const results: Hold[] = [];
  for (let si = 0; si < SECTIONS.length; si++) {
    const s = SECTIONS[si]!;
    if (options.layouts && options.layouts.indexOf(s.id) < 0) continue;
    for (let mi = 0; mi < MODES.length; mi++) {
      if (options.modes && options.modes.indexOf(MODES[mi]!.id) < 0) continue;
      setMode(mi);
      // Start at the layout's first item, scrolled to its start.
      const g = groups[si]!;
      let firstItem = g.children[0]!;
      while (firstItem.group && firstItem.children.length) firstItem = firstItem.children[0]!;
      focus.focus(firstItem);
      await settle();
      await sleep(300);
      const along = s.kind === "row" ? ["ArrowRight", "ArrowLeft"] : ["ArrowDown", "ArrowUp"];
      for (const key of along) {
        results.push(await hold(si, key, ms, repeat));
        await sleep(200);
      }
    }
  }
  return results;
}

const font = new FontFace(FONT, "url(./fonts/Roboto-Regular.woff)");
font
  .load()
  .then((f) => (document as unknown as { fonts: { add(f: FontFace): void } }).fonts.add(f))
  .catch(() => {})
  .then(() => render(() => <App />, renderer, focus));
Object.assign(window, { __glide: { check, modes: MODES, sections: SECTIONS }, __renderer: renderer, __focus: focus });
