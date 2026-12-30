import type { Session } from "./session";

/** Records long tasks where the browser reports them (Chromium 58 and later). */
export function recordLongTasks(session: Session): void {
  const Observer =
    session.window && (session.window as { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver;
  if (!Observer) return;
  const types = Observer.supportedEntryTypes;
  if (types && types.indexOf("longtask") < 0) return;
  const observer = new Observer((list) =>
    session.run(() => {
      const start = performance.now() - session.now();
      for (const entry of list.getEntries()) {
        const t = Math.round(entry.startTime - start);
        if (t >= 0) session.add({ t, type: "slow", kind: "long-task", duration: Math.round(entry.duration) });
      }
    }),
  );
  observer.observe({ entryTypes: ["longtask"] });
  session.undo.push(() => observer.disconnect());
}

/** Records animation frames that came late, by asking for every frame. */
export function recordFrames(session: Session): void {
  const win = session.window;
  if (!win || !win.requestAnimationFrame) return;
  let id = 0;
  let before = 0;
  const frame = (time: number) => {
    if (!session.live) return;
    // A hidden page gets no frames: that gap is not a dropped one.
    if (before && time - before > 100 && !win.document.hidden) {
      const duration = Math.round(time - before);
      session.run(() =>
        session.add({ t: Math.max(0, session.now() - duration), type: "slow", kind: "late-frame", duration }),
      );
    }
    before = win.document.hidden ? 0 : time;
    id = win.requestAnimationFrame(frame);
  };
  id = win.requestAnimationFrame(frame);
  session.undo.push(() => win.cancelAnimationFrame(id));
  const shown = () => (before = 0);
  win.document.addEventListener("visibilitychange", shown);
  session.undo.push(() => win.document.removeEventListener("visibilitychange", shown));
}
