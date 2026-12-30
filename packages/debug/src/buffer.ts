import type { RecordedEvent } from "./types";

/** What an {@link EventBuffer} keeps. */
export interface BufferLimits {
  /** The most events. */
  events: number;
  /** About how many characters. */
  chars: number;
  /** The oldest age in milliseconds, or 0 for any. */
  age: number;
}

interface Entry {
  order: number;
  size: number;
  event: RecordedEvent;
}

// About how much an event holds: its strings, and a little for each field.
export function sizeOf(value: unknown): number {
  if (typeof value === "string") return value.length + 8;
  if (!value || typeof value !== "object") return 8;
  let size = 16;
  for (const key in value) size += key.length + sizeOf((value as Record<string, unknown>)[key]);
  return size;
}

// Logs, requests and slow tasks can come many times a second. When the room runs out they give
// way first while they fill more than half of it, so a chatty app never pushes out what the person did, the
// errors and the marks.
const isBackground = (e: RecordedEvent) => e.type === "console" || e.type === "network" || e.type === "slow";

/** The events in memory: bounded, the oldest dropped first. */
export class EventBuffer {
  declare dropped: number;
  declare private lists: [Entry[], Entry[]];
  declare private chars: [number, number];
  declare private order: number;
  declare private limits: BufferLimits;

  constructor(limits: BufferLimits) {
    this.limits = limits;
    this.dropped = 0;
    this.lists = [[], []];
    this.chars = [0, 0];
    this.order = 0;
  }

  /** Adds an event. The caller may still change its numbers (a duration, a count) while it is kept. */
  add(event: RecordedEvent, now: number): void {
    const which = isBackground(event) ? 1 : 0;
    const size = sizeOf(event);
    this.lists[which].push({ order: this.order++, size, event });
    this.chars[which] += size;
    this.prune(now);
  }

  /** The events kept at `now`, by time. */
  read(now: number): RecordedEvent[] {
    this.prune(now);
    return this.lists[0]
      .concat(this.lists[1])
      .sort((a, b) => a.event.t - b.event.t || a.order - b.order)
      .map((entry) => entry.event);
  }

  private prune(now: number): void {
    const { events, chars, age } = this.limits;
    const [people, background] = this.lists;
    const drop = (which: 0 | 1) => {
      this.chars[which] -= this.lists[which].shift()!.size;
      this.dropped++;
    };
    // Whichever half is over its share gives way, so one half may use what the other leaves.
    while (people.length + background.length > events) drop(background.length > events / 2 ? 1 : 0);
    while (this.chars[0] + this.chars[1] > chars && people.length + background.length)
      drop(background.length && (this.chars[1] > chars / 2 || !people.length) ? 1 : 0);
    if (age <= 0) return;
    for (const which of [0, 1] as const) {
      const list = this.lists[which];
      while (list.length && Math.max(list[0]!.event.t, list[0]!.event.until || 0) < now - age) drop(which);
    }
  }
}
