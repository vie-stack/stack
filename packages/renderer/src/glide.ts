// @js-stack/renderer/glide: motion at a constant speed (linear, no ease in or out) for scrolling a
// row or a column. A new target while it moves goes on from where it is, at the same speed, without
// starting again. Import it from "@js-stack/renderer/glide".
import type { AnimatedProp, Animation, ScrollAnimator } from "./animation";
import type { Node } from "./node";
import type { Renderer } from "./renderer";

/** Options of {@link createGlide}. */
export interface GlideOptions {
  /** Pixels per second (for `scale` and `alpha`: units of the property per second). */
  speed: number;
}

/**
 * Moves nodes at a constant speed. Pass it as the `animator` of a virtual list or of `Row`,
 * `Column` and `Grid` to scroll them linearly: its `tween` takes the scroll's target and leaves
 * out the tween's `duration` and `easing`.
 */
export interface Glide extends ScrollAnimator {
  /** Pixels per second. A change applies at once, to the motions running too. */
  speed: number;
  /** Running motions. */
  readonly running: number;
}

interface Track {
  node: Node;
  prop: AnimatedProp;
  to: number;
  // The time of the last frame that moved it; -1 before its first frame.
  last: number;
  done: () => void;
}

type Values = Record<AnimatedProp, number>;

/**
 * Creates a glide on a renderer: `tween(node, { x })` moves `x` toward its target by `speed`
 * pixels per second of frame time, and lands on the target itself. A tween of a property that is
 * already moving changes only where it goes: the motion keeps its speed (held keys along a rail
 * move it at one steady speed). Nothing runs (no frames) while nothing moves.
 */
export function createGlide(renderer: Renderer, options: GlideOptions): Glide {
  const tracks: Track[] = [];
  let ticking = false;

  function tick(t: number): boolean {
    for (let i = 0; i < tracks.length; i++) {
      const k = tracks[i]!;
      // Its first frame moves one frame's worth (a 60 Hz frame); a stall moves at most 100 ms.
      const step = (glide.speed * (k.last < 0 ? 16 : Math.min(100, t - k.last))) / 1000;
      k.last = t;
      const from = (k.node as unknown as Values)[k.prop];
      const left = k.to - from;
      // The last step lands on the target itself: no overshoot, and a whole-pixel target stays one.
      const end = Math.abs(left) <= step;
      (k.node as unknown as Values)[k.prop] = end ? k.to : left > 0 ? from + step : from - step;
      if (end) {
        tracks.splice(i--, 1);
        k.done();
      }
    }
    return (ticking = tracks.length > 0);
  }

  const find = (node: Node, prop?: AnimatedProp) => {
    for (let i = 0; i < tracks.length; i++) if (tracks[i]!.node === node && tracks[i]!.prop === prop) return i;
    return -1;
  };

  const glide: Glide = {
    speed: options.speed,
    tween(node, to): Animation {
      const promises: Promise<void>[] = [];
      const mine: Track[] = [];
      const dones: (() => void)[] = [];
      for (const key in to) {
        const prop = key as AnimatedProp;
        const value = to[prop]!;
        let k = tracks[find(node, prop)];
        if (!k && (node as unknown as Values)[prop] === value) continue;
        let done!: () => void;
        promises.push(new Promise<void>((r) => (done = r)));
        if (k) {
          // Moving already: only the target changes (the earlier tween counts as replaced).
          k.done();
          k.to = value;
        } else tracks.push((k = { node, prop, to: value, last: -1, done }));
        k.done = done;
        mine.push(k);
        dones.push(done);
      }
      if (!ticking && tracks.length) {
        ticking = true;
        renderer.addTicker(tick);
      }
      return {
        finished: Promise.all(promises).then(() => {}),
        stop() {
          for (let j = 0; j < mine.length; j++) {
            const i = tracks.indexOf(mine[j]!);
            // Only while it is still this tween's motion (a later tween took it over otherwise).
            if (i >= 0 && tracks[i]!.done === dones[j]) {
              tracks.splice(i, 1);
              dones[j]!();
            }
          }
        },
      };
    },
    stop(node, prop) {
      for (let i = 0; i < tracks.length; i++) {
        const k = tracks[i]!;
        if (k.node === node && (!prop || k.prop === prop)) {
          tracks.splice(i--, 1);
          k.done();
        }
      }
    },
    target(node, prop) {
      const k = tracks[find(node, prop)];
      return k ? k.to : (node as unknown as Values)[prop];
    },
    get running() {
      return tracks.length;
    },
  };
  return glide;
}
