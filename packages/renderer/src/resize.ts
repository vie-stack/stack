// @js-stack/renderer/resize: another stage size or pixel ratio at run time. Import it from
// "@js-stack/renderer/resize". A renderer whose size never changes does without it.
import { DIRTY_CHILD, DIRTY_TRANSFORM, DIRTY_VISUAL, type Node } from "./node";
import type { DrawState, Renderer, RendererOwner } from "./renderer";

/**
 * Gives `renderer` another stage size (`width`, `height`) and pixel ratio (`ratio`, e.g.
 * devicePixelRatio; the current one when omitted): its canvas, viewport and `root` follow, and
 * `renderer.width`, `height` and `ratio` are the new ones. No WebGL texture is lost. Nothing happens
 * when the size is the same, or once the renderer is destroyed.
 */
export function resize(renderer: Renderer, width: number, height: number, ratio?: number): void {
  const { root, canvas } = renderer;
  const owner = root.owner as RendererOwner | undefined;
  if (!owner) return;
  const w = width > 0 ? width : renderer.width;
  const h = height > 0 ? height : renderer.height;
  const r = ratio !== undefined && ratio > 0 ? ratio : renderer.ratio;
  const cw = Math.max(1, Math.round(w * r));
  const ch = Math.max(1, Math.round(h * r));
  const ratioChanged = r !== renderer.ratio;
  if (!ratioChanged && w === renderer.width && h === renderer.height && canvas.width === cw && canvas.height === ch)
    return;
  Object.assign(renderer, { width: w, height: h, ratio: r });
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  owner.screen.w = cw;
  owner.screen.h = ch;
  owner.redraw(0, 0, cw, ch, r);
  root.setSize(w, h);
  // No node's clip is this object, so the new draw order checks each node against its clip again;
  // until then they are culled against the whole new screen.
  const screen = { x: 0, y: 0, w: cw, h: ch };
  const visit = (n: Node) => {
    const st = n.draw as DrawState | undefined;
    // What was off the screen, or waited for a texture, may be on it now.
    const waits = st && (!st.inView || (st.imageKey !== null && !st.imageEntry) || st.textEntries.indexOf(null) >= 0);
    if (st) st.clip = screen;
    if (ratioChanged) {
      if (st) st.keysFor = null;
      // Its text is measured at the new ratio (a font's spacing can change with its size).
      n.measure();
      n.flags |= DIRTY_VISUAL | DIRTY_TRANSFORM | (n.children.length ? DIRTY_CHILD : 0);
    } else if (waits) n.mark(DIRTY_VISUAL);
    for (let i = 0; i < n.children.length; i++) visit(n.children[i]!);
  };
  visit(root);
  owner.invalidateDisplay();
}
