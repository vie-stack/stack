import { listen, patch } from "./patch";
import type { Session } from "./session";
import type { Environment, NavigationRecord, PageRecord } from "./types";

/** Reads where the app runs. Every field is left out where the platform does not have it. */
export function readEnvironment(win: (Window & typeof globalThis) | undefined): Environment {
  const env: Environment = {};
  const set = <K extends keyof Environment>(key: K, read: () => Environment[K] | null) => {
    try {
      const value = read();
      if (value !== undefined && value !== null && value !== "") env[key] = value;
    } catch {
      // A platform without it.
    }
  };
  set("timeZone", () => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  if (nav) {
    set("userAgent", () => nav.userAgent);
    set("language", () => nav.language);
    set("touchPoints", () => nav.maxTouchPoints);
    set("cores", () => nav.hardwareConcurrency);
    set("memory", () => (nav as { deviceMemory?: number }).deviceMemory);
    set("online", () => nav.onLine);
  }
  if (win) {
    set("url", () => win.location.href);
    set("viewport", () => (win.innerWidth ? { width: win.innerWidth, height: win.innerHeight } : undefined));
    set("screen", () => ({ width: win.screen.width, height: win.screen.height }));
    set("pixelRatio", () => win.devicePixelRatio);
  }
  return env;
}

/** Records history and hash changes. */
export function recordNavigation(session: Session): void {
  const win = session.window;
  if (!win || !win.history || !win.location) return;
  let url = win.location.href;
  const moved = (action: NavigationRecord["action"]) =>
    session.run(() => {
      const to = win.location.href;
      // A back over a hash fires "popstate", then "hashchange".
      if (to === url && action !== "push") return;
      session.add({ t: session.now(), type: "navigation", action, from: url, to });
      url = to;
    });
  for (const action of ["push", "replace"] as const) {
    session.undo.push(
      patch(
        win.history,
        `${action}State`,
        (original) =>
          function (this: History, ...args: unknown[]) {
            const out: unknown = original.apply(this, args);
            moved(action);
            return out;
          },
      ),
    );
  }
  session.undo.push(listen(win, "popstate", () => moved("back-forward")));
  session.undo.push(listen(win, "hashchange", () => moved("hash")));
}

/** Records the page hidden and shown, resized, turned, on- and offline. */
export function recordPage(session: Session): void {
  const win = session.window;
  if (!win || !win.document) return;
  const add = (action: PageRecord["action"], size?: boolean) => {
    const record: PageRecord = { t: session.now(), type: "page", action };
    if (size) {
      record.width = win.innerWidth;
      record.height = win.innerHeight;
    }
    return session.add(record);
  };
  const on = (target: EventTarget, type: string, handler: () => void) =>
    // A <video> has a "resize" of its own, which the capture phase shows here too.
    session.undo.push(
      listen(target, type, (e: Event) => (e.target as Node | null)?.nodeType !== 1 && session.run(handler)),
    );
  on(win.document, "visibilitychange", () => add(win.document.hidden ? "hidden" : "visible"));
  on(win, "orientationchange", () => add("orientation", true));
  on(win, "online", () => add("online"));
  on(win, "offline", () => add("offline"));
  // A window dragged to a new size fires many: one event, with where it ended.
  let last: PageRecord | undefined;
  on(win, "resize", () => {
    const t = session.now();
    if (last && t - (last.until || last.t) < 500) {
      last.until = t;
      last.width = win.innerWidth;
      last.height = win.innerHeight;
    } else last = add("resize", true);
  });
}
