// vs: plain-native
// A web address in the system's browser, on top of the root.
import { isNativeApp } from "@vie-stack/native";
import { openUrl } from "@vie-stack/native/open";

if (isNativeApp()) openUrl(location.href).then(() => void (document.title = "opened"));
