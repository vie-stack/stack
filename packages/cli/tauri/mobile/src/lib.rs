//! The mobile shell of tvs, in every phone app `tvs` builds (Android and iOS). It gives the web app
//! the behavior of a phone browser without code in the app:
//!
//! - the page sits inside the safe areas (status bar, notch, navigation bar, keyboard) and scrolls
//!   as it does in a browser (iOS: the bounce is back);
//! - the status bar and the area around the page take the app's theme color: the page's
//!   `<meta name="theme-color">`, else `mobile.themeColor` of tvs.config.ts, else the page's
//!   background; the status bar icons turn dark or light to stay readable;
//! - the orientation of `mobile.orientation`;
//! - Android's Back button reaches the page as an Escape key (as a TV remote's Back does). When the
//!   page calls `preventDefault()` on it, that is all; otherwise the webview goes back in its
//!   history, and at the first page the app closes as Android apps do.
//!
//! `tvs` adds it to the app (src/plugins.rs) and writes its settings in tauri.conf.json
//! (`plugins.tvs-mobile`).

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_tvs_mobile);

/// The shell's plugin: its page script and, on a phone, its Kotlin or Swift class.
pub fn init<R: Runtime>() -> TauriPlugin<R, Option<serde_json::Value>> {
    Builder::<R, Option<serde_json::Value>>::new("tvs-mobile")
        .js_init_script(include_str!("init.js"))
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("dev.viestack.mobile", "MobileShellPlugin")?;
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_tvs_mobile)?;
            Ok(())
        })
        .build()
}
