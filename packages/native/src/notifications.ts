// Local notifications: import { scheduleNotification } from "@vie-stack/native/notifications". The
// app needs "notifications" in plugins of tvs.config.ts.
//
// Phones (Android, iOS) schedule them with the system: they come with the app closed, and a tap
// opens the app. Desktops (macOS, Windows, Linux) show one at once and schedule none (no desktop
// system shows an app's notification later without a process of its own): a desktop app shows its
// own when their time comes while it runs, or at its next start. `canScheduleNotifications()` says
// which one the app runs on.
import { NativeError } from "./errors";
import { invokePlugin } from "./invoke";

/** Whether the app may notify: `prompt` when the user was not asked yet. */
export type NotificationPermission = "granted" | "denied" | "prompt";

/** A notification. */
export interface LocalNotification {
  /** The app's id for it: a 32-bit integer (Android wants an int). Showing or scheduling the same id again replaces it. */
  id: number;
  title: string;
  body?: string;
  /** The app's own text, given back by {@link onNotificationOpened} when the user opens it (a route, an id). */
  data?: string;
}

/** A notification to come at a time. */
export interface ScheduledNotification extends LocalNotification {
  /** When it comes: a `Date` or ms since 1970. */
  at: Date | number;
}

/** A notification the user opened (tapped, clicked). */
export interface OpenedNotification {
  id: number;
  data?: string;
}

const FEATURE = "notifications";

/** The event the plugin sends the page when the user opens a notification while the app runs. */
export const NOTIFICATION_OPENED_EVENT = "tvs-notification-opened";

function checkId(id: number): void {
  if (!Number.isInteger(id) || id < -2147483648 || id > 2147483647) {
    throw new NativeError("BAD_INPUT", `A notification's id is a 32-bit integer, not ${id}.`);
  }
}

function note(n: LocalNotification) {
  checkId(n.id);
  if (!n.title) throw new NativeError("BAD_INPUT", "A notification needs a title.");
  return { id: n.id, title: n.title, body: n.body ?? "", data: n.data ?? null };
}

/** Whether the app may notify, without asking. */
export function notificationPermission(): Promise<NotificationPermission> {
  return invokePlugin<NotificationPermission>(FEATURE, "permission");
}

/**
 * Asks the user for the permission to notify when they were not asked yet (Android 13 and newer,
 * iOS, macOS), and gives the answer; once refused, the system asks no more: the user allows it in
 * the system's settings. Call it from a tap or a key, when the user asks for a notification.
 */
export function requestNotificationPermission(): Promise<NotificationPermission> {
  return invokePlugin<NotificationPermission>(FEATURE, "request_permission");
}

/** Whether the system shows a scheduled notification with the app closed: true on phones, false on desktops. */
export function canScheduleNotifications(): Promise<boolean> {
  return invokePlugin<boolean>(FEATURE, "can_schedule");
}

/** Shows a notification now. Rejects with `DENIED` without the permission. */
export async function showNotification(n: LocalNotification): Promise<void> {
  await invokePlugin(FEATURE, "show", note(n));
}

/**
 * Has the system show a notification at `at`, with the app closed too (phones). Rejects with
 * `UNSUPPORTED` on a desktop, `DENIED` without the permission, `BAD_INPUT` for a time passed.
 * On Android the time is exact where the user allows exact alarms (always up to Android 13), else
 * within 10 minutes after it; scheduled notifications come back after a restart.
 */
export async function scheduleNotification(n: ScheduledNotification): Promise<void> {
  const at = typeof n.at === "number" ? n.at : n.at.getTime();
  if (!Number.isFinite(at)) throw new NativeError("BAD_INPUT", "A scheduled notification needs a time, at.");
  await invokePlugin(FEATURE, "schedule", { ...note(n), at: Math.round(at) });
}

/** Cancels scheduled notifications and removes shown ones, by id. */
export async function cancelNotifications(ids: number[]): Promise<void> {
  ids.forEach(checkId);
  if (ids.length) await invokePlugin(FEATURE, "cancel", { ids });
}

/** The notifications scheduled and still to come, with `at` in ms since 1970 (none on a desktop). */
export async function scheduledNotifications(): Promise<(LocalNotification & { at: number })[]> {
  const list = await invokePlugin<{ id: number; title: string; body?: string; data?: string | null; at: number }[]>(
    FEATURE,
    "scheduled",
  );
  return list.map((n) => ({ id: n.id, title: n.title, body: n.body ?? "", data: n.data ?? undefined, at: n.at }));
}

/** The notification the user opened since the last call (one that launched or woke the app), once; `null` with none. */
export async function takeOpenedNotification(): Promise<OpenedNotification | null> {
  const found = await invokePlugin<{ id: number; data?: string | null } | null>(FEATURE, "take_opened");
  return found ? { id: found.id, data: found.data ?? undefined } : null;
}

/**
 * Calls `listener` with each notification the user opens: the one that launched the app (checked
 * at once), one opened while it runs, and one that brought it back from the background. Returns
 * the function that stops it.
 */
export function onNotificationOpened(listener: (n: OpenedNotification) => void): () => void {
  let stopped = false;
  const check = () => {
    if (stopped) return;
    takeOpenedNotification().then(
      (n) => {
        if (n && !stopped) listener(n);
      },
      () => undefined,
    );
  };
  const onVisible = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") check();
  };
  check();
  if (typeof window !== "undefined") {
    window.addEventListener(NOTIFICATION_OPENED_EVENT, check);
    window.addEventListener("focus", check);
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    if (typeof window !== "undefined") {
      window.removeEventListener(NOTIFICATION_OPENED_EVENT, check);
      window.removeEventListener("focus", check);
    }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
  };
}
