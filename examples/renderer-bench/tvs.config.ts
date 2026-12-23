import { defineConfig } from "@vie-stack/cli";

// The bench as a desktop app (tvs build desktop, tvs run desktop) and a phone app (tvs build
// android|ios, tvs run android|ios): its unchanged src/ in a Tauri 2 window or webview. It opens the
// home screen on @js-stack/renderer (viestack.html); the other pages are a Back key away
// (index.html; on Android, the Back button).
export default defineConfig({
  id: "dev.viestack.rendererbench",
  name: "Renderer Bench",
  version: "1.0.0",
  description: "The OTT home screen of @js-stack/renderer, as a desktop and phone app.",
  vendor: "vie-stack",
  web: { command: "node scripts/mixed-images.mjs && vite build", dir: "dist", entry: "viestack.html" },
  desktop: {
    window: { width: 1280, height: 720, fullscreen: false },
    bundle: ["dmg", "nsis", "appimage", "deb"],
    // The dev server of the bench's own dev script.
    devCommand: "node scripts/mixed-images.mjs && vite --port 5190 --strictPort",
    devUrl: "http://localhost:5190",
  },
  mobile: {
    // A TV home screen: 16:9, so the phone turns sideways.
    orientation: "landscape",
    themeColor: "#0b0d12",
    // --host: a phone reaches the dev server over the network.
    devCommand: "node scripts/mixed-images.mjs && vite --port 5190 --strictPort --host",
    devUrl: "http://localhost:5190",
  },
  // The plugins of @vie-stack/native, built into the desktop and phone apps (the page imports none of
  // them, so the web build has none of their code): CI's phone builds compile them.
  plugins: ["photos", "share", "pick"],
  // Hot updates of the whole web bundle (@js-stack/hot-update/tauri): the page does not call it, so
  // the app runs its built-in bundle; CI's phone builds compile the crate. `tvs release` writes a
  // signed release into dist-tv/updates/.
  hotUpdate: { out: "dist-tv/updates" },
  android: { minSdk: 24 },
  ios: { minimumSystemVersion: "15.0" },
});
