// @js-stack/renderer/solid: Solid 2 JSX on the renderer (a universal renderer). Compile the app's
// JSX with Solid's compiler, `generate: "universal"` and `moduleName: "@js-stack/renderer/solid"`.
// Import it from "@js-stack/renderer/solid"; the core never imports it. For TypeScript, set
// `jsxImportSource: "@js-stack/renderer/solid"` (the JSX types are in ./solid/jsx-runtime).
import { createRenderer as createUniversal } from "@solidjs/universal";
import type { ActionHandler, FocusEngine, FocusNode, GroupOptions } from "@vie-stack/focus";
import { Node, type NodeProps } from "./node";
import type { Renderer } from "./renderer";

/** A string child of `<text>`: `<text>Hello {name}</text>`. */
export class TextChild {
  declare value: string;
  declare parent: Node | undefined;
  constructor(value: string) {
    this.value = value;
    this.parent = undefined;
  }
}

type Child = Node | TextChild;

/** Focus props of `<view>` and `<text>`, read when the node enters the tree. */
export interface FocusProps {
  /** The node takes focus (an item). */
  focusable?: boolean;
  /** The node is a focus group of the focusable nodes inside it. */
  focusGroup?: GroupOptions;
  /** Its place among the items of its group. Default: the order they were added. */
  focusOrder?: number;
  /** Focus goes to it (or into it) when it is added. */
  autofocus?: boolean;
  /** See {@link ActionHandler}. */
  onAction?: ActionHandler;
  /** It became, or stopped being, the focused item. */
  onFocusChange?: (focused: boolean) => void;
  /** Focus entered or left it. */
  onWithinChange?: (within: boolean) => void;
  /** Gets the node's focus node once it is registered (after the focus nodes inside it). */
  focusRef?: (focus: FocusNode) => void;
}

/** The props of `<view>` and `<text>`. */
export interface ElementProps extends NodeProps, FocusProps {
  ref?: Node | ((node: Node) => void);
  children?: unknown;
}

interface Extra {
  kids: Child[];
  focus: FocusProps | undefined;
  focusNode: FocusNode | undefined;
  isText: boolean;
}

const extras = new WeakMap<Node, Extra>();
function extra(node: Node): Extra {
  let e = extras.get(node);
  if (!e) {
    e = { kids: [], focus: undefined, focusNode: undefined, isText: false };
    extras.set(node, e);
  }
  return e;
}

const FOCUS_PROPS: Record<string, keyof FocusProps> = {
  focusable: "focusable",
  focusGroup: "focusGroup",
  focusOrder: "focusOrder",
  autofocus: "autofocus",
  onAction: "onAction",
  onFocusChange: "onFocusChange",
  onWithinChange: "onWithinChange",
  focusRef: "focusRef",
};

let engine: FocusEngine | undefined;
let rootNode: Node | undefined;

/** The node's box on the screen now, from the tree (animations included): for the focus engine. */
export function liveRect(n: Node): { x: number; y: number; w: number; h: number } {
  let x = 0;
  let y = 0;
  let w = n._w;
  let h = n._h;
  for (let k: Node | null = n; k; k = k.parent) {
    const s = k._scale;
    x = k._x + k._lx + k._w * (1 - s) * k._pivotX + x * s;
    y = k._y + k._ly + k._h * (1 - s) * k._pivotY + y * s;
    w *= s;
    h *= s;
  }
  return { x, y, w, h };
}

function connected(node: Node): boolean {
  let k: Node | null = node;
  while (k.parent) k = k.parent;
  return k === rootNode;
}

function focusParent(node: Node): FocusNode | undefined {
  for (let k = node.parent; k; k = k.parent) {
    const e = extras.get(k);
    if (e && e.focusNode && e.focusNode.group) return e.focusNode;
  }
  return undefined;
}

const autofocus: FocusNode[] = [];
let autofocusQueued = false;

function register(node: Node): void {
  const e = extras.get(node);
  let fresh: FocusNode | undefined;
  if (engine && e && e.focus && !e.focusNode && (e.focus.focusable || e.focus.focusGroup)) {
    const f = e.focus;
    const fn = engine.add({
      parent: focusParent(node),
      group: f.focusGroup,
      order: f.focusOrder,
      rect: () => liveRect(node),
      onAction: f.onAction,
      onFocusChange: f.onFocusChange && ((v) => f.onFocusChange!(v)),
      onWithinChange: f.onWithinChange && ((v) => f.onWithinChange!(v)),
      data: node,
    });
    e.focusNode = fresh = fn;
    if (f.autofocus) {
      autofocus.push(fn);
      if (!autofocusQueued) {
        autofocusQueued = true;
        Promise.resolve().then(() => {
          autofocusQueued = false;
          const list = autofocus.splice(0, autofocus.length);
          const last = list[list.length - 1];
          if (last && last.attached && engine) engine.focus(last);
        });
      }
    }
  }
  for (const c of node.children) register(c);
  // After the subtree: the ref sees the group's children.
  if (fresh && e!.focus!.focusRef) e!.focus!.focusRef(fresh);
}

function unregister(node: Node): void {
  const e = extras.get(node);
  if (e && e.focusNode) {
    if (engine && e.focusNode.attached) engine.remove(e.focusNode);
    e.focusNode = undefined;
  }
  for (const c of node.children) unregister(c);
}

function updateText(node: Node): void {
  const e = extra(node);
  let s = "";
  for (const k of e.kids) if (k instanceof TextChild) s += k.value;
  node.text = s;
}

const solid = createUniversal<Child>({
  createElement(tag, staticProps) {
    const node = new Node();
    if (tag === "text") extra(node).isText = true;
    if (staticProps) for (const k in staticProps) setProperty(node, k, staticProps[k]);
    return node;
  },
  createTextNode: (value) => new TextChild(value),
  replaceText(t, value) {
    const c = t as TextChild;
    c.value = value;
    if (c.parent) updateText(c.parent);
  },
  isTextNode: (n) => n instanceof TextChild,
  setProperty: (node, name, value) => setProperty(node as Node, name, value),
  insertNode(parent, child, anchor) {
    const p = parent as Node;
    const e = extra(p);
    // The JSX order (texts included), for Solid's sibling walks.
    const old = e.kids.indexOf(child);
    if (old >= 0) e.kids.splice(old, 1);
    const at = anchor ? e.kids.indexOf(anchor) : -1;
    if (at < 0) e.kids.push(child);
    else e.kids.splice(at, 0, child);
    if (child instanceof TextChild) {
      child.parent = p;
      updateText(p);
      return;
    }
    // The next node after it in JSX order is the anchor in the draw order.
    let before: Node | undefined;
    for (let i = e.kids.indexOf(child) + 1; i < e.kids.length; i++) {
      const k = e.kids[i]!;
      if (k instanceof Node && k.parent === p) {
        before = k;
        break;
      }
    }
    const was = child.parent;
    if (was && was !== p) unregister(child);
    p.insert(child, before);
    if (engine && connected(p)) register(child);
  },
  removeNode(parent, child) {
    const p = parent as Node;
    const e = extra(p);
    const i = e.kids.indexOf(child);
    if (i >= 0) e.kids.splice(i, 1);
    if (child instanceof TextChild) {
      child.parent = undefined;
      updateText(p);
      return;
    }
    unregister(child);
    p.remove(child);
  },
  getParentNode: (n) => (n instanceof TextChild ? n.parent : (n as Node).parent || undefined),
  getFirstChild: (n) => (n instanceof Node ? extra(n).kids[0] : undefined),
  getNextSibling(n) {
    const p = n instanceof TextChild ? n.parent : (n as Node).parent;
    if (!p) return undefined;
    const kids = extra(p).kids;
    const i = kids.indexOf(n);
    return i >= 0 ? kids[i + 1] : undefined;
  },
});

function setProperty(node: Node, name: string, value: unknown): void {
  const f = FOCUS_PROPS[name];
  if (f) {
    const e = extra(node);
    if (!e.focus) e.focus = {};
    (e.focus as Record<string, unknown>)[f] = value;
    // Handlers can change after registration.
    if (e.focusNode) {
      if (f === "onAction") e.focusNode.onAction = value as ActionHandler;
      if (f === "focusOrder" && engine && typeof value === "number") engine.setOrder(e.focusNode, value);
    }
    return;
  }
  if (name === "children" || name === "ref") return;
  if (name === "style" && value && typeof value === "object") {
    node.set(value as NodeProps);
    return;
  }
  (node as unknown as Record<string, unknown>)[name] = value;
}

/** Renders Solid JSX into the renderer's root, with focus props wired to `focus` (optional). */
export function render(code: () => unknown, renderer: Renderer, focus?: FocusEngine): () => void {
  engine = focus;
  rootNode = renderer.root;
  return solid.render(code as () => Child, renderer.root);
}

/** Renders Solid JSX into any node (a virtual list's item). Focus props register when the node is in the tree. */
export function renderInto(code: () => unknown, node: Node): () => void {
  return solid.render(code as () => Child, node);
}

/** The focus engine given to {@link render}. */
export function focusEngine(): FocusEngine | undefined {
  return engine;
}

/** The focus node of a node, once registered. */
export function focusNodeOf(node: Node): FocusNode | undefined {
  const e = extras.get(node);
  return e && e.focusNode;
}

/**
 * Registers the focus props of a subtree you inserted yourself (a virtual list item made with
 * `renderInto` and inserted with `Node.insert`). `insertNode` does it for JSX.
 */
export function registerFocus(node: Node): void {
  if (engine && connected(node)) register(node);
}

/** Unregisters a subtree you removed yourself. */
export function unregisterFocus(node: Node): void {
  unregister(node);
}

export const {
  effect,
  memo,
  createComponent,
  createElement,
  createTextNode,
  insertNode,
  insert,
  spread,
  setProp,
  mergeProps,
  applyRef,
  ref,
} = solid;
