import { toRgba, type Color } from "./color";
import type { Entry } from "./atlas";
import type { TextLayout } from "./text";

/** The node changed place or scale: its world transform and everything under it. */
export const DIRTY_TRANSFORM = 1;
/** Its alpha changed: its quads and everything under it. */
export const DIRTY_ALPHA = 2;
/** Color, radius, border, shadow or image: its own quads. */
export const DIRTY_VISUAL = 4;
/** Its text or text style: the lines are laid out again. */
export const DIRTY_TEXT = 8;
/** Its width or height. */
export const DIRTY_SIZE = 16;
/** Its children must be laid out again (a row or column). */
export const DIRTY_LAYOUT = 32;
/** Something under it is dirty: the update walks into it. */
export const DIRTY_CHILD = 64;

/** A shadow under a node: a blurred rounded box. */
export interface Shadow {
  color: Color;
  /** Blur radius in pixels. Default 16. */
  blur?: number;
  /** Grows the box before the blur. Default 0. */
  spread?: number;
  /** Offset. Default 0. */
  x?: number;
  y?: number;
}

/** A border inside the node's box. */
export interface Border {
  width: number;
  color: Color;
}

/** How children of a row or column are spread along it. */
export type Justify = "start" | "center" | "end" | "space-between" | "space-around" | "space-evenly";
/** How children of a row or column are placed across it. */
export type Align = "start" | "center" | "end" | "stretch";

/**
 * What a node's owner (the renderer) is told. A node outside a renderer's tree has none and only
 * records its dirty flags.
 */
export interface NodeOwner {
  /** A node became dirty: draw a frame. */
  requestFrame(): void;
  /** Children were added, removed or reordered, or a node's quads changed in kind or texture. */
  invalidateDisplay(): void;
  /** A node entered the owner's tree. */
  attach(node: Node): void;
  /** A node left it: free its quads and textures. */
  detach(node: Node): void;
  /**
   * A node with no layer and no clip in it was taken out of `from`, and keeps its owner and its
   * quads until the next frame. Then the owner lets it go (`detachTree`) if it is still out of the
   * tree, or, put back by then, checks whether its draw order still holds. Without it, a node taken
   * out is let go at once.
   */
  moved?(node: Node, from: Node): void;
  /** Lays out a text node's lines (sync), or `undefined` when text is not available. */
  measureText(node: Node): TextLayout | undefined;
}

/**
 * What a node's `texture` draws: an object that brings its own pixels and its own code, so the
 * renderer holds none of it. `createDynamicTexture` of `@js-stack/renderer/dynamic-texture` makes one.
 */
export interface NodeTexture {
  /**
   * @internal The node is written: what its image quad draws now, or null (nothing). The texture
   * kept in the node's draw state (`DrawState.texture`) is asked instead of a new one, or of none, so
   * that it can let the node go and hand over.
   */
  _entry(node: Node): Entry<WebGLTexture> | null;
}

/** A node's box after layout, given to `onLayout`: its place in the parent's space and its size. */
export interface Layout {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Every property a node takes, for `set()` and the Solid binding. */
export interface NodeProps {
  /** Place in the parent's space; in a row or column, added to where the line puts the node. */
  x?: number;
  y?: number;
  /** Width; for a text node, the width lines wrap at (0: no wrapping). */
  w?: number;
  /** Height. */
  h?: number;
  /** Uniform scale around the node's center (the pivot). Default 1. */
  scale?: number;
  /** Where the scale pivots, 0 to 1 of the width. Default 0.5. */
  pivotX?: number;
  /** Where the scale pivots, 0 to 1 of the height. Default 0.5. */
  pivotY?: number;
  /** Opacity, multiplied into the children. Default 1. */
  alpha?: number;
  /** Children are clipped to the node's box (a scissor rect). */
  clip?: boolean;
  /** Fill color; for a text node, the text color; for an image, the tint. */
  color?: Color;
  /** The gradient's end color (`gradient` says which way). */
  colorEnd?: Color;
  /** The gradient's direction. Default `vertical` (top to bottom). */
  gradient?: "vertical" | "horizontal";
  /** Corner radius. */
  radius?: number;
  border?: Border | null;
  shadow?: Shadow | null;
  /** Image URL, drawn over the fill. */
  src?: string | null;
  /**
   * Live pixels (a canvas, a video) drawn over the fill in place of `src`: a texture made with
   * `createDynamicTexture` of `@js-stack/renderer/dynamic-texture`.
   */
  texture?: NodeTexture | null;
  /**
   * How the image fills the box: `fill` stretches it (the default), `contain` draws all of it at
   * its own shape, centered (the fill shows around it), `cover` fills the box with its middle.
   */
  fit?: "fill" | "contain" | "cover";
  /** The image is in and drawn: called once per `src` with the file's own size. */
  onLoad?: ((node: Node, size: { width: number; height: number }) => void) | null;
  /** The image did not load or decode: called once per `src`. */
  onError?: ((node: Node, error: Error) => void) | null;
  /**
   * Called after the frame in which the node's place in its parent (layout included) or size
   * changed, and after its first frame in the tree.
   */
  onLayout?: ((node: Node, layout: Layout) => void) | null;
  /** Text: makes the node a text node. */
  text?: string | null;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: string | number;
  /** Line height in pixels. Default 1.2 times the font size. */
  lineHeight?: number;
  /** At most this many lines; the last one ends with an ellipsis. 0: no limit. */
  maxLines?: number;
  textAlign?: "left" | "center" | "right";
  /** Lays the children out in a row or a column. */
  layout?: "row" | "column" | null;
  gap?: number;
  /** Inside space: one number, or `[top, right, bottom, left]`. */
  padding?: number | [number, number, number, number];
  justify?: Justify;
  align?: Align;
  /** Share of the free space along the parent's row or column. */
  grow?: number;
  /** Outside the parent's row or column (placed by x and y). */
  absolute?: boolean;
  /** Every child has this size along the row or column: placed by index without measuring. */
  itemSize?: number;
  /** Hidden nodes and their children are not drawn. */
  hidden?: boolean;
  /**
   * Makes the node a translate layer: moving it (x, y, or a parent's move) moves its children on
   * the GPU with one uniform, without writing their quads again. For containers that scroll (a
   * page, a rail's content). Children of a layer are not culled against the screen, so keep what
   * is in it bounded (a virtual list). At most 63 layers are active; more act as plain nodes.
   */
  layer?: boolean;
  /**
   * The text nodes inside it (at any depth) show together: none of them is drawn until each has its
   * lines rastered, so a card's year never shows without its title. Set it before the node is drawn.
   * Default false.
   */
  textGroup?: boolean;
}

let nextId = 1;

/**
 * A node of the scene: a box with a fill, border, shadow, image or text, and children. Setting a
 * property only records a dirty flag and asks the owner for a frame; the work is done once per
 * frame for the dirty nodes.
 */
export class Node {
  declare readonly id: number;
  declare owner: NodeOwner | undefined;
  declare parent: Node | null;
  declare readonly children: Node[];
  /** Dirty flags (`DIRTY_*`). */
  declare flags: number;
  /** For you: a name, the data the node stands for. */
  declare tag: unknown;

  declare _x: number;
  declare _y: number;
  declare _w: number;
  declare _h: number;
  declare _scale: number;
  declare _pivotX: number;
  declare _pivotY: number;
  declare _alpha: number;
  declare _clip: boolean;
  declare _layer: boolean;
  declare _hidden: boolean;
  declare _color: number;
  declare _colorEnd: number;
  declare _gradient: number;
  declare _radius: number;
  declare _borderWidth: number;
  declare _borderColor: number;
  declare _shadow: Shadow | null;
  declare _shadowColor: number;
  declare _src: string | null;
  declare _texture: NodeTexture | null;
  declare _fit: "fill" | "contain" | "cover";
  declare _text: string | null;
  declare _fontSize: number;
  declare _fontFamily: string;
  declare _fontWeight: string;
  declare _lineHeight: number;
  declare _maxLines: number;
  declare _textAlign: "left" | "center" | "right";
  /** Set by `w`/`h` (not by text or layout): a text node keeps it instead of its measured size. */
  declare _userW: boolean;
  declare _userH: boolean;

  declare _layout: number; // 0 none, 1 row, 2 column
  declare _gap: number;
  declare _padding: [number, number, number, number];
  declare _justify: Justify;
  declare _align: Align;
  declare _grow: number;
  /**
   * What the parent's row or column last gave a `grow` child along its line (`_grown`, NaN for
   * nothing) and the child's own size then (`_ownMain`): the next pass grows it from its own size,
   * not from the size it grew to, so it shrinks again when its siblings or its parent change.
   */
  declare _grown: number;
  declare _ownMain: number;
  declare _absolute: boolean;
  declare _itemSize: number;
  /** Where the parent's row or column put the node; its own `x` and `y` are added. */
  declare _lx: number;
  declare _ly: number;
  declare onLoad: NodeProps["onLoad"];
  declare onError: NodeProps["onError"];
  declare onLayout: NodeProps["onLayout"];

  /**
   * Set by the renderer: the node's translate layer (0: not one), and for a layer, where its
   * children's space starts on the stage.
   */
  declare layerIndex: number;
  /** See {@link NodeProps.textGroup}. */
  declare textGroup: boolean;
  declare ox: number;
  declare oy: number;
  /**
   * World transform, set by the renderer: position of the node's origin (in the space of the
   * nearest layer above it: the stage when there is none), scale and alpha.
   */
  declare wx: number;
  declare wy: number;
  declare ws: number;
  declare wa: number;
  /** The laid-out text lines, set by the renderer. */
  declare textLayout: TextLayout | undefined;
  /** The renderer's own state of the node (quad slots, image entry). */
  declare draw: unknown;

  constructor(props?: NodeProps) {
    const self = this as { id: number; children: Node[] };
    self.id = nextId++;
    self.children = [];
    this.owner = undefined;
    this.parent = null;
    this.flags = DIRTY_TRANSFORM | DIRTY_VISUAL;
    this.tag = undefined;
    this._x = 0;
    this._y = 0;
    this._lx = 0;
    this._ly = 0;
    this._w = 0;
    this._h = 0;
    this._scale = 1;
    this._pivotX = 0.5;
    this._pivotY = 0.5;
    this._alpha = 1;
    this._clip = false;
    this._layer = false;
    this.textGroup = false;
    this.layerIndex = 0;
    this.ox = 0;
    this.oy = 0;
    this._hidden = false;
    this._color = 0;
    this._colorEnd = 0;
    this._gradient = 0;
    this._radius = 0;
    this._borderWidth = 0;
    this._borderColor = 0;
    this._shadow = null;
    this._shadowColor = 0;
    this._src = null;
    this._texture = null;
    this._fit = "fill";
    this._text = null;
    this._fontSize = 24;
    this._fontFamily = "sans-serif";
    this._fontWeight = "normal";
    this._lineHeight = 0;
    this._maxLines = 0;
    this._textAlign = "left";
    this._userW = false;
    this._userH = false;
    this._layout = 0;
    this._gap = 0;
    this._padding = [0, 0, 0, 0];
    this._justify = "start";
    this._align = "start";
    this._grow = 0;
    this._grown = NaN;
    this._ownMain = 0;
    this._absolute = false;
    this._itemSize = 0;
    this.wx = 0;
    this.wy = 0;
    this.ws = 1;
    this.wa = 1;
    this.textLayout = undefined;
    this.draw = undefined;
    if (props) this.set(props);
  }

  /** Sets many properties at once. */
  set(props: NodeProps): this {
    const any = this as unknown as Record<string, unknown>;
    for (const key in props) any[key] = (props as Record<string, unknown>)[key];
    return this;
  }

  /** Marks the node dirty and asks for a frame. */
  mark(flag: number): void {
    this.flags |= flag;
    for (let p = this.parent; p && !(p.flags & DIRTY_CHILD); p = p.parent) p.flags |= DIRTY_CHILD;
    if (flag & DIRTY_SIZE) {
      // A row or column lays its children out again when one changes size.
      const p = this.parent;
      if (p && p._layout && !this._absolute) p.markLayout();
    }
    if (this.owner) this.owner.requestFrame();
  }

  /** The children must be laid out again; a container sized by its children tells its own parent. */
  markLayout(): void {
    if (this._layout) this.mark(DIRTY_LAYOUT);
  }

  // --- tree ---

  /** Adds a child at the end, or before `before`. A node in another parent is moved. */
  insert(child: Node, before?: Node | null): Node {
    if (child.parent) child.parent.remove(child);
    // Taken out of another renderer's tree in this frame: that one lets it go now.
    if (child.owner && child.owner !== this.owner) detachTree(child, child.owner);
    const i = before ? this.children.indexOf(before) : -1;
    if (i < 0) this.children.push(child);
    else this.children.splice(i, 0, child);
    child.parent = this;
    child._lx = child._ly = 0;
    child.flags |= DIRTY_TRANSFORM | DIRTY_ALPHA | DIRTY_VISUAL;
    child.mark(DIRTY_TRANSFORM);
    this.markLayout();
    // Its quads join the draw order when they are written (a node with none changes nothing).
    // A node taken out of this tree in this frame (`moved`) is still attached: it keeps its quads.
    if (this.owner) {
      if (child.owner !== this.owner) attachTree(child, this.owner);
      this.owner.requestFrame();
    }
    return child;
  }

  /** Removes a child. */
  remove(child: Node): void {
    const i = this.children.indexOf(child);
    if (i < 0) return;
    this.children.splice(i, 1);
    child.parent = null;
    this.markLayout();
    if (this.owner) {
      // Nothing in it is a layer or a clip: it keeps its quads until the next frame, so put back in
      // the tree by then (a card a rail moves to another place) it is only moved.
      if (this.owner.moved && plain(child)) this.owner.moved(child, this);
      else {
        detachTree(child, this.owner);
        this.owner.invalidateDisplay();
      }
      this.owner.requestFrame();
    }
  }

  /** Removes all children. */
  clear(): void {
    while (this.children.length) this.remove(this.children[this.children.length - 1]!);
  }

  // --- transform ---

  get x(): number {
    return this._x;
  }
  set x(v: number) {
    if (v !== this._x) {
      this._x = v;
      this.mark(DIRTY_TRANSFORM);
    }
  }
  get y(): number {
    return this._y;
  }
  set y(v: number) {
    if (v !== this._y) {
      this._y = v;
      this.mark(DIRTY_TRANSFORM);
    }
  }
  get w(): number {
    return this._w;
  }
  set w(v: number) {
    this._userW = true;
    this.setSize(v, this._h);
  }
  get h(): number {
    return this._h;
  }
  set h(v: number) {
    this._userH = true;
    this.setSize(this._w, v);
  }
  /** Alias of `w`. */
  get width(): number {
    return this._w;
  }
  set width(v: number) {
    this.w = v;
  }
  /** Alias of `h`. */
  get height(): number {
    return this._h;
  }
  set height(v: number) {
    this.h = v;
  }
  /** Sets the size without marking it as the user's (layout and text use it). */
  setSize(w: number, h: number): void {
    if (w === this._w && h === this._h) return;
    this._w = w;
    this._h = h;
    // The pivot moves with the size, and so does a layout inside the node.
    this.mark(DIRTY_SIZE | DIRTY_VISUAL | (this._scale !== 1 ? DIRTY_TRANSFORM : 0));
    if (this._layout) this.mark(DIRTY_LAYOUT);
    if (this._text !== null && this._userW) this.mark(DIRTY_TEXT);
  }
  /** Sets where a row or column puts the node (its own `x` and `y` are added). */
  place(x: number, y: number): void {
    if (x !== this._lx || y !== this._ly) {
      this._lx = x;
      this._ly = y;
      this.mark(DIRTY_TRANSFORM);
    }
  }
  get scale(): number {
    return this._scale;
  }
  set scale(v: number) {
    if (v !== this._scale) {
      this._scale = v;
      this.mark(DIRTY_TRANSFORM);
    }
  }
  get pivotX(): number {
    return this._pivotX;
  }
  set pivotX(v: number) {
    this._pivotX = v;
    this.mark(DIRTY_TRANSFORM);
  }
  get pivotY(): number {
    return this._pivotY;
  }
  set pivotY(v: number) {
    this._pivotY = v;
    this.mark(DIRTY_TRANSFORM);
  }
  get alpha(): number {
    return this._alpha;
  }
  set alpha(v: number) {
    if (v !== this._alpha) {
      // Nodes at alpha 0 are left out of the draw order with their children; a leaf stays in it, empty.
      if ((v <= 0 || this._alpha <= 0) && this.owner && this.children.length) this.owner.invalidateDisplay();
      this._alpha = v;
      this.mark(DIRTY_ALPHA);
    }
  }
  get clip(): boolean {
    return this._clip;
  }
  set clip(v: boolean) {
    if (v !== this._clip) {
      this._clip = v;
      if (this.owner) this.owner.invalidateDisplay();
      this.mark(DIRTY_TRANSFORM);
    }
  }
  get layer(): boolean {
    return this._layer;
  }
  set layer(v: boolean) {
    if (v !== this._layer) {
      this._layer = v;
      if (this.owner) this.owner.invalidateDisplay();
      this.mark(DIRTY_TRANSFORM);
    }
  }
  get hidden(): boolean {
    return this._hidden;
  }
  set hidden(v: boolean) {
    if (v !== this._hidden) {
      this._hidden = v;
      if (this.owner) this.owner.invalidateDisplay();
      this.mark(DIRTY_TRANSFORM);
    }
  }

  // --- look ---

  get color(): Color {
    return this._color;
  }
  set color(v: Color) {
    const c = toRgba(v);
    if (c !== this._color) {
      // A fill that comes or goes changes the node's quads: writeNode sees it and rebuilds the
      // draw order only then.
      this._color = c;
      this.mark(DIRTY_VISUAL);
    }
  }
  get colorEnd(): Color {
    return this._colorEnd;
  }
  set colorEnd(v: Color) {
    this._colorEnd = toRgba(v);
    if (!this._gradient) this._gradient = 1;
    if (this.owner) this.owner.invalidateDisplay();
    this.mark(DIRTY_VISUAL);
  }
  get gradient(): "vertical" | "horizontal" {
    return this._gradient === 2 ? "horizontal" : "vertical";
  }
  set gradient(v: "vertical" | "horizontal") {
    this._gradient = v === "horizontal" ? 2 : 1;
    this.mark(DIRTY_VISUAL);
  }
  get radius(): number {
    return this._radius;
  }
  set radius(v: number) {
    if (v !== this._radius) {
      this._radius = v;
      this.mark(DIRTY_VISUAL);
    }
  }
  get border(): Border | null {
    return this._borderWidth ? { width: this._borderWidth, color: this._borderColor } : null;
  }
  set border(v: Border | null) {
    const w = v ? v.width : 0;
    const c = v ? toRgba(v.color) : 0;
    if (w === this._borderWidth && c === this._borderColor) return;
    this._borderWidth = w;
    this._borderColor = c;
    this.mark(DIRTY_VISUAL);
  }
  get shadow(): Shadow | null {
    return this._shadow;
  }
  set shadow(v: Shadow | null) {
    this._shadow = v;
    this._shadowColor = v ? toRgba(v.color) : 0;
    this.mark(DIRTY_VISUAL);
  }
  get src(): string | null {
    return this._src;
  }
  set src(v: string | null) {
    if (v === undefined) v = null;
    if (v !== this._src) {
      this._src = v;
      // Its quads are written again; the draw order is built again only when they change.
      this.mark(DIRTY_VISUAL);
    }
  }

  get texture(): NodeTexture | null {
    return this._texture;
  }
  set texture(v: NodeTexture | null) {
    if (v === undefined) v = null;
    if (v !== this._texture) {
      this._texture = v;
      this.mark(DIRTY_VISUAL);
    }
  }

  get fit(): "fill" | "contain" | "cover" {
    return this._fit;
  }
  set fit(v: "fill" | "contain" | "cover") {
    this._fit = v;
    this.mark(DIRTY_VISUAL);
  }

  // --- text ---

  get text(): string | null {
    return this._text;
  }
  set text(v: string | null) {
    if (v === undefined) v = null;
    if (v !== this._text) {
      this._text = v;
      this.textChanged();
    }
  }
  get fontSize(): number {
    return this._fontSize;
  }
  set fontSize(v: number) {
    if (v !== this._fontSize) {
      this._fontSize = v;
      this.textChanged();
    }
  }
  get fontFamily(): string {
    return this._fontFamily;
  }
  set fontFamily(v: string) {
    if (v !== this._fontFamily) {
      this._fontFamily = v;
      this.textChanged();
    }
  }
  get fontWeight(): string | number {
    return this._fontWeight;
  }
  set fontWeight(v: string | number) {
    const s = String(v);
    if (s !== this._fontWeight) {
      this._fontWeight = s;
      this.textChanged();
    }
  }
  get lineHeight(): number {
    return this._lineHeight;
  }
  set lineHeight(v: number) {
    if (v !== this._lineHeight) {
      this._lineHeight = v;
      this.textChanged();
    }
  }
  get maxLines(): number {
    return this._maxLines;
  }
  set maxLines(v: number) {
    if (v !== this._maxLines) {
      this._maxLines = v;
      this.textChanged();
    }
  }
  get textAlign(): "left" | "center" | "right" {
    return this._textAlign;
  }
  set textAlign(v: "left" | "center" | "right") {
    if (v !== this._textAlign) {
      this._textAlign = v;
      this.textChanged();
    }
  }

  /** Lays the text out now (sync), so its size is known before the parent's layout runs. */
  textChanged(): void {
    // As `src`: the draw order is built again only when its quads change.
    this.mark(DIRTY_TEXT);
    this.measure();
  }

  /** Measures the text and takes its size, unless `w`/`h` were set. */
  measure(): void {
    if (this._text === null || !this.owner) return;
    const t = this.owner.measureText(this);
    this.textLayout = t;
    if (!t) return;
    const w = this._userW ? this._w : t.width;
    const h = this._userH ? this._h : t.height;
    this.setSize(w, h);
  }

  // --- layout ---

  get layout(): "row" | "column" | null {
    return this._layout === 1 ? "row" : this._layout === 2 ? "column" : null;
  }
  set layout(v: "row" | "column" | null) {
    this._layout = v === "row" ? 1 : v === "column" ? 2 : 0;
    if (!this._layout) for (const c of this.children) c.place(0, 0);
    this.mark(DIRTY_LAYOUT);
  }
  get gap(): number {
    return this._gap;
  }
  set gap(v: number) {
    this._gap = v;
    this.markLayout();
  }
  get padding(): number | [number, number, number, number] {
    return this._padding;
  }
  set padding(v: number | [number, number, number, number]) {
    this._padding = typeof v === "number" ? [v, v, v, v] : v;
    this.markLayout();
  }
  get justify(): Justify {
    return this._justify;
  }
  set justify(v: Justify) {
    this._justify = v;
    this.markLayout();
  }
  get align(): Align {
    return this._align;
  }
  set align(v: Align) {
    this._align = v;
    this.markLayout();
  }
  get grow(): number {
    return this._grow;
  }
  set grow(v: number) {
    this._grow = v;
    if (this.parent) this.parent.markLayout();
  }
  get absolute(): boolean {
    return this._absolute;
  }
  set absolute(v: boolean) {
    this._absolute = v;
    if (v) this.place(0, 0);
    if (this.parent) this.parent.markLayout();
  }
  get itemSize(): number {
    return this._itemSize;
  }
  set itemSize(v: number) {
    this._itemSize = v;
    this.markLayout();
  }

  /** The node's box on the screen (stage pixels), from the last frame's world transform. */
  screenRect(): { x: number; y: number; w: number; h: number } {
    let ox = 0;
    let oy = 0;
    for (let p = this.parent; p; p = p.parent)
      if (p.layerIndex > 0) {
        ox = p.ox;
        oy = p.oy;
        break;
      }
    return { x: this.wx + ox, y: this.wy + oy, w: this._w * this.ws, h: this._h * this.ws };
  }
}

/** Whether nothing in `node` is a layer or a clip: what a move may keep the quads of. */
function plain(node: Node): boolean {
  if (node._layer || node._clip) return false;
  for (const c of node.children) if (!plain(c)) return false;
  return true;
}

function attachTree(node: Node, owner: NodeOwner): void {
  node.owner = owner;
  owner.attach(node);
  if (node._text !== null) node.measure();
  for (const c of node.children) attachTree(c, owner);
}

/** Takes a node and what it holds out of their owner: it frees their quads and textures. */
export function detachTree(node: Node, owner: NodeOwner): void {
  owner.detach(node);
  node.owner = undefined;
  // The owner freed its quads: when it comes back, every node of it is written again, not only
  // the one inserted (its children would otherwise only shift quads they no longer have). Its
  // transform is not marked: the insert moves the whole subtree, and a child's `onLayout` is not
  // called when its own place did not change.
  node.flags |= DIRTY_VISUAL;
  if (node.children.length) node.flags |= DIRTY_CHILD;
  for (const c of node.children) detachTree(c, owner);
}

/** Puts a node into an owner's tree as its root. */
export function attachRoot(node: Node, owner: NodeOwner): void {
  attachTree(node, owner);
  owner.invalidateDisplay();
  node.mark(DIRTY_TRANSFORM);
}
