/** @jsxImportSource @js-stack/renderer/solid */
import { For, createSignal } from "solid-js";
import { Node, type Renderer } from "@js-stack/renderer";
import type { Animator } from "@js-stack/renderer/animation";
import { createVirtualList, type VirtualList } from "@js-stack/renderer/virtual";
import { registerFocus, renderInto, unregisterFocus } from "@js-stack/renderer/solid";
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

interface Ctx {
  animator: Animator;
  renderer: Renderer;
  /** Cards preloaded on each side of a virtual rail's made ones. */
  preload: number;
  scrollPage(rail: number): void;
}

function Card(props: { item: Item; index: number; rail: number; ctx: Ctx; onFocus(index: number): void }) {
  const [focused, setFocused] = createSignal(false);
  let node!: Node;
  return (
    <view
      ref={node}
      w={CARD.width}
      h={CARD.height + CARD.text}
      focusable
      focusOrder={props.index}
      onFocusChange={focusCallback(`${props.rail}:${props.index}`, (f: boolean) => {
        setFocused(f);
        if (FOCUS_SCALE) props.ctx.animator.tween(node, { scale: f ? CARD.scale : 1 }, { duration: 150 });
        if (f) props.onFocus(props.index);
      })}
    >
      <view
        w={CARD.width}
        h={CARD.height}
        radius={12}
        color={COLORS.card}
        src={props.item.image}
        border={focused() ? { width: 4, color: COLORS.ring } : null}
        shadow={FOCUS_SCALE && focused() ? { color: "#000000cc", blur: 24, y: 8 } : null}
      />
      <text
        y={CARD.height + 8}
        w={CARD.width}
        fontSize={22}
        maxLines={1}
        fontFamily={FONT}
        color={focused() ? COLORS.text : COLORS.muted}
      >
        {props.item.title}
      </text>
    </view>
  );
}

function Rail(props: { rail: RailData; index: number; ctx: Ctx; virtual: boolean }) {
  const count = props.rail.items.length;
  let list: VirtualList | undefined;
  let content!: Node;
  const disposers = new Map<number, () => void>();
  // The focused card: Left and Right stop at the ends of the rail (no spatial move to another rail).
  let at = 0;
  const onFocus = (i: number) => {
    at = i;
    if (list) list.scrollTo(i);
    else props.ctx.animator.tween(content, { x: -railOffset(i, count) }, { duration: 250 });
  };
  const card = (item: Item, i: number) => (
    <Card item={item} index={i} rail={props.index} ctx={props.ctx} onFocus={onFocus} />
  );
  // Virtual: only the cards on the screen (and 2 on each side) exist.
  const viewport = (n: Node) => {
    if (!props.virtual) return;
    list = createVirtualList({
      parent: n,
      count,
      itemSize: CARD.width,
      gap: CARD.gap,
      padding: PAD,
      viewport: STAGE.width,
      animator: props.ctx.animator,
      duration: 250,
      create(i) {
        const holder = new Node();
        disposers.set(
          i,
          renderInto(() => card(props.rail.items[i]!, i), holder),
        );
        return holder;
      },
      // The posters of the next cards load ahead, at the lowest priority.
      preload: props.ctx.preload,
      preloadItem: (i) => props.ctx.renderer.preload(props.rail.items[i]!.image, CARD.width, CARD.height),
      mounted: (_i, node) => registerFocus(node),
      destroy(i, node) {
        unregisterFocus(node);
        const d = disposers.get(i);
        disposers.delete(i);
        if (d) d();
      },
    });
  };
  return (
    <view
      y={RAILS_Y + props.index * RAIL_HEIGHT}
      w={STAGE.width}
      h={RAIL_HEIGHT}
      focusGroup={{ topology: "row", memory: true }}
      onAction={(a) => (a === "left" && at === 0) || (a === "right" && at === count - 1)}
      onWithinChange={focusCallback("", (w: boolean) => w && props.ctx.scrollPage(props.index))}
    >
      <text x={PAD} fontSize={32} fontFamily={FONT} color={COLORS.text}>
        {props.rail.title}
      </text>
      <view ref={viewport} y={52} w={STAGE.width} h={CARD.height + CARD.text}>
        {props.virtual ? null : (
          <view ref={content} layer layout="row" itemSize={CARD.width} gap={CARD.gap} padding={[0, PAD, 0, PAD]}>
            <For each={props.rail.items}>{(item, i) => card(item, i())}</For>
          </view>
        )}
      </view>
    </view>
  );
}

function Button(props: { label: string; primary?: boolean; autofocus?: boolean; ctx: Ctx }) {
  const [focused, setFocused] = createSignal(false);
  return (
    <view
      h={64}
      layout="row"
      padding={[16, 36, 16, 36]}
      radius={32}
      color={focused() ? "#ffffffff" : props.primary ? COLORS.accent : "#ffffff33"}
      focusable
      autofocus={props.autofocus}
      onFocusChange={focusCallback(`hero:${props.label}`, (f: boolean) => {
        setFocused(f);
        if (f) props.ctx.scrollPage(-1);
      })}
    >
      <text fontSize={28} fontFamily={FONT} color={focused() ? "#000000ff" : "#ffffffff"}>
        {props.label}
      </text>
    </view>
  );
}

function Hero(props: { ctx: Ctx }) {
  return (
    <view w={STAGE.width} h={HERO.height} focusGroup={{ topology: "row" }}>
      <view w={STAGE.width} h={HERO.height} src={HERO.image} color={COLORS.card} />
      <view w={STAGE.width} h={HERO.height} color="#0b0b0f00" colorEnd={COLORS.bg} />
      <view w={1100} h={HERO.height} color="#0b0b0fe6" colorEnd="#0b0b0f00" gradient="horizontal" />
      <text x={PAD} y={170} fontSize={72} fontFamily={FONT} color={COLORS.text}>
        {HERO.title}
      </text>
      <text x={PAD} y={270} w={820} fontSize={28} lineHeight={40} maxLines={3} fontFamily={FONT} color={COLORS.muted}>
        {HERO.description}
      </text>
      <view x={PAD} y={420} layout="row" gap={24}>
        <Button label="Play" primary autofocus ctx={props.ctx} />
        <Button label="More info" ctx={props.ctx} />
      </view>
    </view>
  );
}

function Nav() {
  return (
    <view w={STAGE.width} h={96} color="#0b0b0fcc" colorEnd="#0b0b0f00">
      <text x={PAD} y={26} fontSize={36} fontFamily={FONT} color={COLORS.accent}>
        STACK TV
      </text>
      <view x={360} y={28} layout="row" gap={40}>
        <For each={NAV}>
          {(label, i) => (
            <text fontSize={28} fontFamily={FONT} color={i() === 0 ? COLORS.text : COLORS.muted}>
              {label}
            </text>
          )}
        </For>
      </view>
    </view>
  );
}

export function App(props: { animator: Animator; renderer: Renderer; virtual: boolean; preload: number }) {
  let page!: Node;
  const ctx: Ctx = {
    animator: props.animator,
    renderer: props.renderer,
    preload: props.preload,
    scrollPage: (rail) => props.animator.tween(page, { y: -pageOffset(rail) }, { duration: 300 }),
  };
  return (
    <>
      <view ref={page} layer focusGroup={{ topology: "column" }}>
        <Hero ctx={ctx} />
        <For each={RAILS}>{(rail, i) => <Rail rail={rail} index={i()} ctx={ctx} virtual={props.virtual} />}</For>
      </view>
      <Nav />
    </>
  );
}
