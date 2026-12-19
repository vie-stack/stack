// A grid of 1000 posters (6 per line) driven by D-pad focus with @vie-stack/focus, made two ways:
// ?mode=virtual (default) with @js-stack/renderer/virtual (only the lines on the screen and a
// margin exist, nodes are reused), ?mode=all with every card made in one scrolling layer (what an
// app or an adapter does without a virtual grid). ?count=<n> changes the number of posters.
// scripts/grid.mjs runs both in headless Chrome and writes results/grid.{json,md}.
import { createRenderer, type Node } from "@js-stack/renderer";
import { createAnimator } from "@js-stack/renderer/animation";
import { createVirtualList } from "@js-stack/renderer/virtual";
import { createFocusEngine, type FocusNode } from "@vie-stack/focus";
import { COLORS, FONT, STAGE } from "../data";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") === "all" ? "all" : "virtual";
const count = Number(params.get("count") || 1000);
const LANES = 6;
const CARD = { w: 240, h: 360, gap: 40, title: 40 };
const LINE = CARD.h + CARD.title + CARD.gap;
const LEFT = (STAGE.width - LANES * CARD.w - (LANES - 1) * CARD.gap) / 2;
const TOP = 80;

const t0 = performance.now();
const renderer = createRenderer({
  target: document.getElementById("app")!,
  width: STAGE.width,
  height: STAGE.height,
  clearColor: COLORS.bg,
});
const animator = createAnimator(renderer);
const focus = createFocusEngine();
const group = focus.add({ group: { topology: "grid", columns: LANES } });
const nodes = new Map<number, FocusNode>();
const viewport = renderer.createNode({ x: LEFT, y: TOP, w: STAGE.width - 2 * LEFT, h: STAGE.height - TOP });
renderer.root.insert(viewport);

// A card: its poster (a placeholder color under it) and its title. `show` points it at an item.
function makeCard(i: number): Node {
  const card = renderer.createNode({ w: CARD.w, h: CARD.h + CARD.title });
  card.insert(renderer.createNode({ w: CARD.w, h: CARD.h, radius: 12, color: COLORS.card }));
  card.insert(
    renderer.createNode({ y: CARD.h + 8, w: CARD.w, fontFamily: FONT, fontSize: 24, maxLines: 1, color: COLORS.muted }),
  );
  show(card, i);
  return card;
}
function show(card: Node, i: number): void {
  card.children[0]!.src = `./img/poster-${(i % 120) + 1}.png`;
  card.children[1]!.text = `Title ${i + 1}`;
  card.tag = i;
  card.scale = 1;
}
let scrollTo: (i: number) => void;
const register = (i: number, card: Node) =>
  nodes.set(
    i,
    focus.add({
      parent: group,
      order: i,
      data: i,
      onFocusChange(on) {
        animator.tween(card, { scale: on ? 1.08 : 1 }, { duration: 150 });
        if (on) scrollTo(i);
      },
    }),
  );
const unregister = (i: number) => {
  const n = nodes.get(i);
  if (n) focus.remove(n);
  nodes.delete(i);
};

let content: Node;
if (mode === "virtual") {
  const list = createVirtualList({
    parent: viewport,
    count,
    direction: "column",
    lanes: LANES,
    laneSize: CARD.w,
    laneGap: CARD.gap,
    itemSize: CARD.h + CARD.title,
    gap: CARD.gap,
    margin: 1,
    animator,
    duration: 200,
    create: makeCard,
    reuse: show,
    mounted: register,
    destroy: unregister,
  });
  content = list.content;
  scrollTo = (i) => list.scrollTo(i);
} else {
  content = renderer.createNode({ layer: true });
  viewport.insert(content);
  for (let i = 0; i < count; i++) {
    const card = makeCard(i);
    card.x = (i % LANES) * (CARD.w + CARD.gap);
    card.y = Math.floor(i / LANES) * LINE;
    content.insert(card);
    register(i, card);
  }
  scrollTo = (i) => animator.tween(content, { y: -Math.floor(i / LANES) * LINE }, { duration: 200 });
}
focus.focus(nodes.get(0)!);

// Frame times: the gaps between animation frames, and the renderer's own work per drawn frame.
const gaps: number[] = [];
const work: number[] = [];
let last = 0;
let recording = false;
const tick = (t: number) => {
  if (recording && last) gaps.push(t - last);
  last = t;
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
renderer.onFrame((s) => recording && work.push(s.frameMs));

const pct = (xs: number[], p: number) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! : 0;
};
let firstFrame = 0;
renderer.onFrame(() => {
  if (!firstFrame) firstFrame = performance.now() - t0;
});

const nodesIn = (n: Node): number => n.children.reduce((a, c) => a + nodesIn(c), 1);

Object.assign(globalThis, {
  __grid: {
    mode,
    ready: () => renderer.stats.frames > 0 && renderer.stats.pendingUploads === 0,
    // Presses Down `lines` times, `every` ms apart (a held key), then Up as many times.
    async run(lines: number, every: number) {
      const press = (d: "down" | "up") => focus.move(d);
      gaps.length = 0;
      work.length = 0;
      recording = true;
      for (let k = 0; k < lines; k++) {
        press("down");
        await new Promise((r) => setTimeout(r, every));
      }
      for (let k = 0; k < lines; k++) {
        press("up");
        await new Promise((r) => setTimeout(r, every));
      }
      await new Promise((r) => setTimeout(r, 500));
      recording = false;
      const s = renderer.stats;
      return {
        mode,
        count,
        firstFrameMs: firstFrame,
        nodes: nodesIn(renderer.root),
        cards: content.children.length,
        textureMB: s.textureBytes / 1048576,
        quads: s.quads,
        frames: gaps.length,
        gapP50: pct(gaps, 50),
        gapP95: pct(gaps, 95),
        gapMax: pct(gaps, 100),
        long: gaps.filter((g) => g > 25).length,
        workP50: pct(work, 50),
        workP95: pct(work, 95),
        workMax: pct(work, 100),
        focused: focus.focused()!.data,
      };
    },
  },
});
