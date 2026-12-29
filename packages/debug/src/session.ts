import type { Undo } from "./patch";
import type { RecordedEvent, RecorderOptions, Target, TargetRequest } from "./types";

/** What the parts of the recorder get for one recording, from `start()` to `stop()`. */
export interface Session {
  /** `false` after `stop()`: a wrapper that could not be taken out only passes calls on. */
  live: boolean;
  /** The page, or `undefined` outside a browser. */
  window: (Window & typeof globalThis) | undefined;
  options: RecorderOptions;
  /** Milliseconds since the start. */
  now(): number;
  /** Keeps an event. */
  add<E extends RecordedEvent>(event: E): E;
  /** Runs `work` while the recording is live; what it throws goes to `onFailure`, never to the app. */
  run(work: () => void): void;
  /** Whether the app or the overlay asked to leave an event out. */
  skipped(event: Event): boolean;
  /** Describes the target of an event. */
  target(request: TargetRequest): Target | undefined;
  /** Something the state should be read next to happened (an uncaught error). */
  onError(): void;
  /** What `stop()` runs, last added first. */
  undo: Undo[];
}

/** Whether two targets are the same thing. */
export function sameTarget(a: Target | undefined, b: Target | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.component === b.component && a.label === b.label && a.id === b.id && a.path === b.path && a.typing === b.typing
  );
}
