import { isSensitive, MASK, maskText } from "./mask";
import type { RecorderOptions, Recording } from "./types";

// Fields the format itself writes: a reader branches on them, and they hold nothing of the app.
const FIXED =
  /^(events\.)?(format|version|startedAt|type|action|level|kind|via|method|reason|by|pointer|typing|modifiers)$/;
// The app's own data, whose names, numbers and booleans are the app's too.
const OWN = /^(app|mark\.data|state\.state)(\.|$)/;

/**
 * The recording as it may leave the device: the built-in masking on every text, then the app's `redact` on
 * every value. It returns a copy.
 */
export function redactRecording(recording: Recording, options: RecorderOptions): Recording {
  const { redact, sensitiveNames } = options;
  const leaf = (value: string | number | boolean, path: string): unknown => {
    const masked = typeof value === "string" ? maskText(value, sensitiveNames) : value;
    if (!redact) return masked;
    try {
      const out = redact(masked, path);
      if (out === null || out === undefined) return MASK;
      return OWN.test(path) ? out : String(out);
    } catch (error) {
      if (options.onFailure) options.onFailure(error);
      return MASK;
    }
  };
  const walk = (value: unknown, path: string, own: boolean): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, path, own));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        const inner = (value as Record<string, unknown>)[key];
        const at = path ? `${path}.${key}` : key;
        const name = own ? String(leaf(key, path)) : key;
        const kept =
          own &&
          isSensitive(key, sensitiveNames) &&
          typeof inner !== "boolean" &&
          inner !== null &&
          inner !== "undefined"
            ? MASK
            : walk(inner, at, own || OWN.test(at));
        Object.defineProperty(out, name, { value: kept, enumerable: true, configurable: true, writable: true });
      }
      return out;
    }
    if (typeof value === "string" || (own && (typeof value === "number" || typeof value === "boolean")))
      return leaf(value, path);
    return value;
  };
  const out = { ...recording } as Recording;
  if (recording.app) out.app = walk(recording.app, "app", true) as Recording["app"];
  out.environment = walk(recording.environment, "environment", false) as Recording["environment"];
  out.events = recording.events.map((event) => {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(event)) {
      const value = (event as unknown as Record<string, unknown>)[key];
      const path = `${event.type}.${key}`;
      // `mark.data` and `state.state` are the app's; `mark.name` and the rest are texts of ours.
      copy[key] = FIXED.test(key) ? value : walk(value, path, OWN.test(path));
    }
    return copy as unknown as (typeof recording.events)[number];
  });
  if (recording.screenshot && recording.screenshot.data && redact) {
    // Only the app can tell what a picture shows: anything but a picture in return drops it.
    const data = leaf(recording.screenshot.data, "screenshot");
    if (typeof data === "string" && data.startsWith("data:")) out.screenshot = { ...recording.screenshot, data };
    else delete out.screenshot;
  }
  return out;
}
