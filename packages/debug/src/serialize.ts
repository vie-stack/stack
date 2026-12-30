import { isSensitive, MASK } from "./mask";

/** The longest text one event keeps. */
export const MAX_TEXT = 2000;
/** The longest stack one error keeps. */
export const MAX_STACK = 4000;

/** Cuts a text and says so. */
export function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + `… (${text.length - max} more characters)` : text;
}

/** An error's name, message, stack and causes as one text. */
export function errorText(error: { name?: unknown; message?: unknown; stack?: unknown; cause?: unknown }): string {
  let out = "";
  let e: typeof error | undefined = error;
  for (let depth = 0; e && depth < 3; depth++) {
    const head = `${String(e.name || "Error")}: ${String(e.message || "")}`;
    const stack = typeof e.stack === "string" ? e.stack : "";
    // Some engines leave the message out of the stack.
    const text = !stack ? head : stack.indexOf(String(e.message || "")) >= 0 ? stack : `${head}\n${stack}`;
    out += (depth ? "\nCaused by: " : "") + text;
    e = isError(e.cause) ? e.cause : undefined;
  }
  return out;
}

/** Whether a value is an error, from this page or another frame. */
export function isError(value: unknown): value is Error {
  return (
    value instanceof Error ||
    (typeof value === "object" &&
      value !== null &&
      /^\[object (Error|DOMException)\]$/.test(Object.prototype.toString.call(value)))
  );
}

const isElement = (v: object): v is Element =>
  (v as Node).nodeType === 1 && typeof (v as Element).tagName === "string" && !("toJSON" in v);

/**
 * A plain JSON copy of any value: cycles, functions, elements and getters are named instead of followed,
 * values under a sensitive name are masked, and it stops after about `max` characters.
 */
export function toPlain(value: unknown, max: number, sensitive?: RegExp, maxDepth = 6): unknown {
  let left = max;
  const seen: object[] = [];
  const text = (s: string) => {
    const out = cut(s, Math.max(0, Math.min(MAX_TEXT, left)));
    left -= out.length;
    return out;
  };
  const walk = (v: unknown, depth: number): unknown => {
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "number") {
      left -= 4;
      return isFinite(v) ? v : String(v);
    }
    if (typeof v === "string") return text(v);
    if (typeof v !== "object") return typeof v === "function" ? `[function ${v.name || "anonymous"}]` : String(v);
    if (isError(v)) return text(errorText(v));
    if (v instanceof Date) return isNaN(v.getTime()) ? "Invalid Date" : v.toISOString();
    if (v instanceof RegExp) return String(v);
    if (isElement(v)) return `<${v.tagName.toLowerCase()}${v.id ? "#" + v.id : ""}>`;
    if (seen.indexOf(v) >= 0) return "[circular]";
    if (depth >= maxDepth) return Array.isArray(v) ? `[array of ${v.length}]` : "[object]";
    if (typeof ArrayBuffer !== "undefined" && (v instanceof ArrayBuffer || ArrayBuffer.isView(v)))
      return `[${v.byteLength} bytes]`;
    seen.push(v);
    let out: unknown;
    if (Array.isArray(v) || v instanceof Set) {
      const items: unknown[] = Array.isArray(v) ? v : [];
      if (v instanceof Set) v.forEach((item) => items.push(item));
      const list: unknown[] = [];
      for (let i = 0; i < items.length; i++) {
        if (left <= 0 || i >= 100) {
          list.push(`… ${items.length - i} more`);
          break;
        }
        list.push(walk(items[i], depth + 1));
      }
      out = list;
    } else {
      const map: Record<string, unknown> = {};
      const put = (key: string, read: () => unknown) => {
        left -= key.length + 4;
        const inner = isSensitive(key, sensitive) ? maskValue(read()) : walk(read(), depth + 1);
        // Not an assignment: a key named __proto__ must stay data.
        Object.defineProperty(map, key, { value: inner, enumerable: true, configurable: true, writable: true });
      };
      if (v instanceof Map) v.forEach((item, key) => left > 0 && put(String(key), () => item));
      else {
        const keys = Object.keys(v);
        for (let i = 0; i < keys.length; i++) {
          if (left <= 0 || i >= 100) {
            map["…"] = `${keys.length - i} more`;
            break;
          }
          const key = keys[i]!;
          const d = Object.getOwnPropertyDescriptor(v, key);
          put(key, () => (d && d.get ? "[getter]" : (v as Record<string, unknown>)[key]));
        }
      }
      out = map;
    }
    seen.pop();
    return out;
  };
  return walk(value, 0);
}

/** A sensitive value: that there was one still helps ("the token was null"). */
export function maskValue(value: unknown): unknown {
  return value === null || value === undefined || value === "" || typeof value === "boolean"
    ? value === undefined
      ? "undefined"
      : value
    : MASK;
}

/** One line for the arguments of a `console` call, with the `%s`, `%d`, `%o` and `%c` of its first one applied. */
export function formatArgs(args: readonly unknown[], sensitive?: RegExp): string {
  let i = 0;
  const show = (v: unknown): string => {
    if (typeof v === "string") return v;
    const plain = toPlain(v, MAX_TEXT, sensitive, 4);
    return typeof plain === "string" ? plain : JSON.stringify(plain);
  };
  let out = "";
  if (typeof args[0] === "string") {
    i = 1;
    out = args[0].replace(/%([sdifoOc%])/g, (all, kind: string) => {
      if (kind === "%") return "%";
      if (i >= args.length) return all;
      const arg = args[i++];
      return kind === "c" ? "" : show(arg);
    });
  }
  for (; i < args.length && out.length <= MAX_TEXT; i++) out += (out ? " " : "") + show(args[i]);
  // A logged error brings its stack: worth more room than a line.
  return cut(out, args.some(isError) ? MAX_STACK : MAX_TEXT);
}
