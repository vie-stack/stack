//! Saves images and videos to the photo library: Android's media store (Pictures or Movies, an
//! album as a folder), the iOS Photos library (add-only permission), or the user's Pictures and
//! Movies folders on a desktop. The page calls it through `@vie-stack/native/photos`; `tvs` adds it
//! to the app when tvs.config.ts lists "photos" in plugins.

use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::{
    ipc::{InvokeBody, Request},
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

include!("../../common.rs");

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_tvs_photos);

#[cfg(mobile)]
struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[derive(Deserialize)]
struct PathArgs {
    path: String,
    kind: Option<String>,
    name: Option<String>,
    album: Option<String>,
}

#[tauri::command]
async fn save<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<Value, String> {
    let (path, kind, name, album) = if let Some(bytes) = body_bytes(&request) {
        if bytes.is_empty() {
            return Err(fail("BAD_INPUT", "there is no data to save"));
        }
        let name = safe_name(&header(&request, "x-tvs-name").unwrap_or_else(|| "image.jpg".into()));
        let file = new_cache_dir(&app, "tvs-photos")?.join(&name);
        std::fs::write(&file, bytes).map_err(|e| fail("FAILED", e))?;
        let kind = header(&request, "x-tvs-kind").unwrap_or_else(|| "image".into());
        (file, kind, name, header(&request, "x-tvs-album"))
    } else {
        let InvokeBody::Json(value) = request.body() else {
            return Err(fail("BAD_INPUT", "save takes data or { path }"));
        };
        let args: PathArgs = serde_json::from_value(value.clone()).map_err(|e| fail("BAD_INPUT", e))?;
        let path = PathBuf::from(&args.path);
        if !path.is_file() || !is_app_file(&app, &path) {
            return Err(fail(
                "BAD_INPUT",
                format!("{} is not a file of the app (pass data, or a picked file)", args.path),
            ));
        }
        let name = safe_name(&args.name.unwrap_or_else(|| {
            path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
        }));
        (path, args.kind.unwrap_or_else(|| "image".into()), name, args.album)
    };
    if kind != "image" && kind != "video" {
        return Err(fail("BAD_INPUT", format!("kind must be image or video, not {kind}")));
    }
    let album = album.map(|a| safe_name(&a)).filter(|a| a != "file");
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native
            .0
            .run_mobile_plugin_async::<Value>("save", json!({ "path": path, "kind": kind, "name": name, "album": album }))
            .await
            .map_err(native_error)
    }
    #[cfg(desktop)]
    {
        let resolver = app.path();
        let base = if kind == "video" { resolver.video_dir() } else { resolver.picture_dir() };
        let base = base.map_err(|e| fail("UNSUPPORTED", format!("this desktop has no Pictures or Movies folder: {e}")))?;
        let dir = match album {
            Some(a) => base.join(a),
            None => base,
        };
        std::fs::create_dir_all(&dir).map_err(|e| fail("FAILED", e))?;
        let mut dest = dir.join(&name);
        let mut n = 1;
        while dest.exists() {
            let p = std::path::Path::new(&name);
            let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
            dest = dir.join(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        std::fs::copy(&path, &dest).map_err(|e| fail("FAILED", e))?;
        Ok(json!({ "path": dest }))
    }
}

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tvs-photos")
        .invoke_handler(tauri::generate_handler![save])
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _app.manage(Native(_api.register_android_plugin("dev.viestack.plugins.photos", "PhotosPlugin")?));
            #[cfg(target_os = "ios")]
            _app.manage(Native(_api.register_ios_plugin(init_plugin_tvs_photos)?));
            Ok(())
        })
        .build()
}
