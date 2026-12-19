//! Opens the system share sheet: Android's chooser (files through a FileProvider), iOS's activity
//! sheet. Desktops have none: `share` rejects with UNSUPPORTED there. The page calls it through
//! `@vie-stack/native/share`; `tvs` adds it to the app when tvs.config.ts lists "share" in plugins.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{
    ipc::Request,
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};
#[cfg(mobile)]
use tauri::Manager;

include!("../../common.rs");

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_tvs_share);

#[cfg(mobile)]
struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[derive(Deserialize, Serialize)]
struct SharedFile {
    path: String,
    #[serde(rename = "type")]
    mime: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct ShareArgs {
    title: Option<String>,
    text: Option<String>,
    url: Option<String>,
    #[serde(default)]
    files: Vec<SharedFile>,
}

/// Writes the bytes of a file to share into the app's cache, and returns its path.
#[tauri::command]
async fn stage<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<Value, String> {
    let Some(bytes) = body_bytes(&request) else {
        return Err(fail("BAD_INPUT", "stage takes the file's bytes"));
    };
    let name = safe_name(&header(&request, "x-tvs-name").unwrap_or_else(|| "file".into()));
    let file = new_cache_dir(&app, "tvs-share")?.join(name);
    std::fs::write(&file, bytes).map_err(|e| fail("FAILED", e))?;
    Ok(serde_json::json!({ "path": file }))
}

#[tauri::command]
async fn share<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<Value, String> {
    let args: ShareArgs = json_args(&request)?;
    for f in &args.files {
        let path = PathBuf::from(&f.path);
        if !path.is_file() || !is_app_file(&app, &path) {
            return Err(fail("BAD_INPUT", format!("{} is not a file of the app", f.path)));
        }
    }
    if args.text.is_none() && args.url.is_none() && args.files.is_empty() {
        return Err(fail("BAD_INPUT", "share needs text, url or files"));
    }
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("share", &args).await.map_err(native_error)
    }
    #[cfg(desktop)]
    {
        let _ = (app, args);
        Err(fail("UNSUPPORTED", "desktops have no share sheet: offer a copy or a save there"))
    }
}

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tvs-share")
        .invoke_handler(tauri::generate_handler![stage, share])
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _app.manage(Native(_api.register_android_plugin("dev.viestack.plugins.share", "SharePlugin")?));
            #[cfg(target_os = "ios")]
            _app.manage(Native(_api.register_ios_plugin(init_plugin_tvs_share)?));
            Ok(())
        })
        .build()
}
