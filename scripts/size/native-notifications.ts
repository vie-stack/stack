// vs: plain-native
// A local notification scheduled for tomorrow, and the one the user opened, on top of the root.
import { isNativeApp } from "@vie-stack/native";
import {
  onNotificationOpened,
  requestNotificationPermission,
  scheduleNotification,
} from "@vie-stack/native/notifications";

if (isNativeApp()) {
  onNotificationOpened((n) => void (document.title = n.data ?? ""));
  requestNotificationPermission().then((p) =>
    p === "granted"
      ? scheduleNotification({ id: 1, title: "Tomorrow", at: Date.now() + 86400000, data: "/x" })
      : undefined,
  );
}
