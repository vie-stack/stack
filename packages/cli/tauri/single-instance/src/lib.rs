//! One copy of a `tvs` desktop app at a time (`desktop.singleInstance` in tvs.config.ts, on by
//! default). A second launch (the Start menu, the Dock, a shortcut) does not start another process,
//! which would share the webview's profile and the app's data: the window already open is shown,
//! restored and focused instead. `tvs` registers it first, as Tauri's single-instance plugin needs.
use tauri::{plugin::TauriPlugin, Manager, Runtime};

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.webview_windows().into_values().next() {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    })
}
