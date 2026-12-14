// @js-stack/renderer/animation: tweens (in milliseconds) and springs on x, y, scale and alpha,
// driven by the renderer's frame loop (frames run only while something moves). Import it from
// "@js-stack/renderer/animation".
import type { Node } from "./node";
import type { Renderer } from "./renderer";

/** The properties an animation can move: the cheap ones (a transform or alpha, no layout). */
export type AnimatedProp = "x" | "y" | "scale" | "alpha";

/** Maps time (0 to 1) to progress (0 to 1). */
export type Easing = (t: number) => number;

/** Common easings. */
export const easings = {
  linear: (t: number) => t,
  easeOut: (t: number) => 1 - (1 - t) * (1 - t) * (1 - t),
  easeIn: (t: number) => t * t * t,
  easeInOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};

/** Options of a tween. */
export interface TweenOptions {
  /** Milliseconds. */
  duration: number;
  /** Milliseconds before it starts. Default 0. */
  delay?: number;
  /** Default `easings.easeOut`. */
  easing?: Easing;
  /**
   * The most time, in ms, one frame moves it on. After a long frame (a page of images decoding, a
   * busy main thread) it moves as far as `maxStep` ms would, and the rest follows a little later:
   * the next frame shows no jump. Off by default (the tween keeps to the clock); 34 is two frames
   * at 60 Hz. The cap follows the device: a frame is capped only when it is also longer than twice
   * the recent frames' average, so on a device whose every frame is long the animation keeps to the
   * clock instead of running in slow motion.
   */
  maxStep?: number;
}

/** Options of a spring. */
export interface SpringOptions {
  /** Default 170. */
  stiffness?: number;
  /** Default 26. */
  damping?: number;
  /** Default 1. */
  mass?: number;
  /** It stops when it is this close and this slow. Default 0.01. */
  precision?: number;
  /** The most time, in ms, one frame moves it on, as `TweenOptions.maxStep` (which follows the device). Default 100 (fixed). */
  maxStep?: number;
  /**
   * False: it never passes its target. A spring that would go past it (one still fast from an
   * earlier target) stops there instead. Default true.
   */
  overshoot?: boolean;
}

/** A running animation. */
export interface Animation {
  /** Resolves when it reaches its end (also when stopped or replaced). */
  readonly finished: Promise<void>;
  /** Stops it where it is. */
  stop(): void;
}

/** Runs animations on a renderer's nodes. */
export interface Animator {
  /**
   * Moves the properties to their values over `duration` ms. Replaces running animations of them,
   * except a tween already going to the same value (or a property already at it): that one goes on.
   */
  tween(node: Node, to: Partial<Record<AnimatedProp, number>>, options: TweenOptions): Animation;
  /** Moves the properties with a spring; a running spring keeps its velocity. */
  spring(node: Node, to: Partial<Record<AnimatedProp, number>>, options?: SpringOptions): Animation;
  /** Stops the node's animations (of one property, or all). */
  stop(node: Node, prop?: AnimatedProp): void;
  /** Where a property is going: the end of its running animation, or its value. */
  target(node: Node, prop: AnimatedProp): number;
  /** Running animations. */
  readonly running: number;
}

/**
 * What a virtual list and `Row`, `Column` and `Grid` call to animate their scrolling: an
 * {@link Animator}, or a glide (`@js-stack/renderer/glide`) for a constant speed.
 */
export type ScrollAnimator = Pick<Animator, "tween" | "stop" | "target">;

interface Track {
  node: Node;
  prop: AnimatedProp;
  from: number;
  to: number;
  // tween
  start: number;
  delay: number;
  duration: number;
  easing: Easing;
  // spring (duration < 0)
  velocity: number;
  stiffness: number;
  damping: number;
  mass: number;
  precision: number;
  overshoot: boolean;
  // The longest frame step in ms (0: none for a tween), whether it follows the device (maxStep given),
  // and the time of the last frame.
  cap: number;
  adapt: boolean;
  last: number;
  done: () => void;
}

// Pixels (or 1/255 steps of alpha) per unit of the property.
function unit(k: Track): number {
  if (k.prop === "scale") return Math.max(k.node.w, k.node.h);
  return k.prop === "alpha" ? 255 : 1;
}

/** Creates an animator on a renderer. Nothing runs (no frames) while no animation does. */
export function createAnimator(renderer: Renderer): Animator {
  const tracks: Track[] = [];
  let ticking = false;

  const find = (node: Node, prop: AnimatedProp) => {
    for (let i = 0; i < tracks.length; i++) if (tracks[i]!.node === node && tracks[i]!.prop === prop) return i;
    return -1;
  };

  // The recent frames' average interval (0 until a frame is seen) and the last frame's time (-1 after idle).
  let pace = 0;
  let lastTick = -1;
  // A track's cap this frame: with maxStep, never under twice the recent frames' average.
  const capOf = (k: Track) => (k.adapt ? Math.max(k.cap, 2 * pace) : k.cap);

  function tick(t: number): boolean {
    for (let i = 0; i < tracks.length; i++) {
      const k = tracks[i]!;
      let value: number;
      let end = false;
      if (k.duration >= 0) {
        if (k.start < 0) k.start = t;
        // A frame later than the cap moves it as if only `cap` ms had passed.
        else if (k.cap && t - k.last > capOf(k)) k.start += t - k.last - capOf(k);
        k.last = t;
        const p = k.duration > 0 ? (t - k.start - k.delay) / k.duration : 1;
        if (p < 0) continue;
        end = p >= 1;
        value = end ? k.to : k.from + (k.to - k.from) * k.easing(p);
        // The tail of an ease that would move less than a quarter pixel (an alpha step less than a
        // quarter of 1/255) ends now: the frames it would draw show nothing new.
        if (!end && Math.abs(k.to - value) * unit(k) < 0.25) {
          end = true;
          value = k.to;
        }
      } else {
        // Semi-implicit Euler in steps of at most 1/120 s.
        if (k.last < 0) k.last = t - 16;
        let dt = Math.min(capOf(k) / 1000, (t - k.last) / 1000);
        k.last = t;
        let x = (k.node as unknown as Record<string, number>)[k.prop]!;
        let passed = false;
        while (dt > 0 && !passed) {
          const h = Math.min(dt, 1 / 120);
          const force = -k.stiffness * (x - k.to) - k.damping * k.velocity;
          k.velocity += (force / k.mass) * h;
          const next = x + k.velocity * h;
          // Without overshoot, a step that goes past the target stops on it.
          passed = !k.overshoot && (next - k.to) * (x - k.to) < 0;
          x = passed ? k.to : next;
          dt -= h;
        }
        // A step that left the numbers (a velocity carried from a NaN) ends on the target: never ending, it
        // would ask for a frame every vsync for good.
        end = passed || !isFinite(x) || (Math.abs(x - k.to) < k.precision && Math.abs(k.velocity) < k.precision);
        value = end ? k.to : x;
      }
      (k.node as unknown as Record<string, number>)[k.prop] = value;
      if (end) {
        tracks.splice(i--, 1);
        k.done();
      }
    }
    // The average follows the frames after this one's caps were read, so a long frame is capped first.
    const gap = lastTick < 0 ? 0 : t - lastTick;
    if (gap > 0 && gap < 1000) pace = pace ? pace + (gap - pace) * 0.2 : gap;
    ticking = tracks.length > 0;
    lastTick = ticking ? t : -1;
    return ticking;
  }

  function add(
    node: Node,
    to: Partial<Record<AnimatedProp, number>>,
    make: (prop: AnimatedProp, from: number, to: number, velocity: number, last: number) => Track,
    keep: boolean,
  ): Animation {
    const promises: Promise<void>[] = [];
    const mine: Track[] = [];
    for (const key in to) {
      const prop = key as AnimatedProp;
      const value = to[prop]!;
      // A target that is not a number (a size divided by 0) is not animated: a spring would never settle.
      if (!isFinite(value)) continue;
      const i = find(node, prop);
      let velocity = 0;
      let last = -1;
      const from = (node as unknown as Record<string, number>)[prop]!;
      if (keep && (i >= 0 ? tracks[i]!.to === value && tracks[i]!.duration >= 0 : from === value)) {
        // Already going there (or there): the running tween goes on, as a CSS transition does
        // when its value is set again; restarting it would ease again from where it is.
        if (i >= 0) {
          const k = tracks[i]!;
          const before = k.done;
          promises.push(new Promise<void>((r) => (k.done = () => (before(), r()))));
          mine.push(k);
        }
        continue;
      }
      if (i >= 0) {
        velocity = tracks[i]!.velocity;
        last = tracks[i]!.last;
        tracks[i]!.done();
        tracks.splice(i, 1);
      }
      let done!: () => void;
      promises.push(new Promise<void>((r) => (done = r)));
      const track = make(prop, from, value, velocity, last);
      track.done = done;
      tracks.push(track);
      mine.push(track);
    }
    if (!ticking && tracks.length) {
      ticking = true;
      renderer.addTicker(tick);
    }
    return {
      finished: Promise.all(promises).then(() => {}),
      stop() {
        for (const k of mine) {
          const i = tracks.indexOf(k);
          if (i >= 0) {
            tracks.splice(i, 1);
            k.done();
          }
        }
      },
    };
  }

  const base = (node: Node, prop: AnimatedProp, from: number, to: number): Track => ({
    node,
    prop,
    from,
    to,
    start: -1,
    delay: 0,
    duration: 0,
    easing: easings.easeOut,
    velocity: 0,
    stiffness: 170,
    damping: 26,
    mass: 1,
    precision: 0.01,
    overshoot: true,
    cap: 0,
    adapt: false,
    last: -1,
    done: () => {},
  });

  return {
    tween(node, to, options) {
      return add(
        node,
        to,
        (prop, from, value) => {
          const k = base(node, prop, from, value);
          k.duration = Math.max(0, options.duration);
          k.delay = options.delay || 0;
          k.easing = options.easing || easings.easeOut;
          k.cap = options.maxStep || 0;
          k.adapt = !!options.maxStep;
          return k;
        },
        true,
      );
    },
    spring(node, to, options = {}) {
      return add(
        node,
        to,
        (prop, from, value, velocity, last) => {
          const k = base(node, prop, from, value);
          k.duration = -1;
          k.velocity = velocity;
          // Sent on while it runs: its next frame moves it by the time since the last one, as if it had
          // not been replaced (a key each frame on a slow device would otherwise run it in slow motion).
          k.last = last;
          if (options.stiffness) k.stiffness = options.stiffness;
          if (options.damping) k.damping = options.damping;
          if (options.mass) k.mass = options.mass;
          if (options.precision) k.precision = options.precision;
          k.cap = options.maxStep || 100;
          k.adapt = !!options.maxStep;
          k.overshoot = options.overshoot !== false;
          return k;
        },
        false,
      );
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
      const i = find(node, prop);
      return i >= 0 ? tracks[i]!.to : (node as unknown as Record<string, number>)[prop]!;
    },
    get running() {
      return tracks.length;
    },
  };
}
