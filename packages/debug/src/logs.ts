import { listen, patch } from "./patch";
import { cut, errorText, formatArgs, isError, MAX_STACK, MAX_TEXT } from "./serialize";
import type { Session } from "./session";
import type { ConsoleRecord, ErrorRecord } from "./types";

// The same line or error again within this time is counted on the first one.
const RUN = 1000;

/** Records the calls of `console`. */
export function recordConsole(session: Session): void {
  if (typeof console === "undefined") return;
  let last: ConsoleRecord | undefined;
  // Formatting a value can run code of the app, which may log.
  let busy = false;
  for (const level of ["debug", "log", "info", "warn", "error"] as const) {
    session.undo.push(
      patch(
        console,
        level,
        (original) =>
          function (this: Console, ...args: unknown[]) {
            if (!busy) {
              busy = true;
              session.run(() => {
                const text = formatArgs(args, session.options.sensitiveNames);
                const t = session.now();
                if (last && last.level === level && last.text === text && t - (last.until || last.t) < RUN) {
                  last.count = (last.count || 1) + 1;
                  last.until = t;
                } else last = session.add({ t, type: "console", level, text });
              });
              busy = false;
            }
            return original.apply(this, args) as unknown;
          },
      ),
    );
  }
}

/** Records uncaught errors, unhandled rejections and files that did not load. */
export function recordErrors(session: Session): void {
  const win = session.window;
  if (!win || !win.addEventListener) return;
  let last: ErrorRecord | undefined;
  const add = (kind: ErrorRecord["kind"], message: string, stack?: string, at?: string) => {
    const t = session.now();
    const text = cut(message, MAX_TEXT);
    if (last && last.kind === kind && last.message === text && t - (last.until || last.t) < RUN) {
      last.count = (last.count || 1) + 1;
      last.until = t;
      return;
    }
    const record: ErrorRecord = { t, type: "error", kind, message: text };
    if (stack) record.stack = cut(stack, MAX_STACK);
    if (at) record.at = at;
    last = session.add(record);
    if (kind !== "resource") session.onError();
  };
  const thrown = (kind: ErrorRecord["kind"], error: unknown, message?: string, at?: string) => {
    if (isError(error)) add(kind, `${error.name}: ${error.message}`, error.stack ? errorText(error) : undefined, at);
    else add(kind, message || formatArgs([error], session.options.sensitiveNames), undefined, at);
  };
  session.undo.push(
    listen(win, "error", (e: ErrorEvent) =>
      session.run(() => {
        const el = e.target as (Element & { src?: string; href?: string }) | null;
        if (el && (el as unknown) !== win && el.tagName) {
          // An image, a script or a stylesheet that did not load: the event does not reach the window otherwise.
          add("resource", `<${el.tagName.toLowerCase()}> did not load: ${el.src || el.href || "(no address)"}`);
          return;
        }
        const at = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined;
        thrown("error", e.error, e.message, at);
      }),
    ),
  );
  session.undo.push(
    listen(win, "unhandledrejection", (e: PromiseRejectionEvent) => session.run(() => thrown("rejection", e.reason))),
  );
}
