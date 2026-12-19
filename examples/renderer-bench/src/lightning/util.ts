// Shared helpers for the @lightningjs/renderer benchmark pages: RGBA hex conversion and a thin
// animation wrapper that stops any active tween on the same node without snapping it back to its
// start value (CoreAnimationController.stop defaults to reset=true and releases to a pool on stop).
import type { IAnimationController, INode, INodeAnimateProps } from "@lightningjs/renderer";

export const hex = (c: string): number => parseInt(c.slice(1), 16);

const active = new WeakMap<INode, IAnimationController>();

type StopNoReset = IAnimationController & { stop(reset?: boolean): IAnimationController };

/** Stops an active animation on `node` at its current value, if any. */
export function stopAnim(node: INode): void {
  const prev = active.get(node);
  if (!prev) return;
  active.delete(node);
  (prev as StopNoReset).stop(false);
}

/** Tweens `node`'s properties over `duration` ms with ease-out, replacing any active tween on it. */
export function animateTo(node: INode, props: Partial<INodeAnimateProps>, duration: number): void {
  stopAnim(node);
  const ctrl = node.animate(props, { duration, easing: "ease-out", stopMethod: false });
  active.set(node, ctrl);
  ctrl.on("stopped", () => {
    if (active.get(node) === ctrl) active.delete(node);
  });
  ctrl.start();
}
