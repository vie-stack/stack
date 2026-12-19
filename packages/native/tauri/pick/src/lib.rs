//! Picks files, photos and videos: Android's document picker and photo picker, iOS's Files and
//! Photos pickers (neither needs a permission), or a desktop's open dialog. Every picked file is
//! copied into the app's cache (`tvs-pick/`), the only place `read` reads from. The page calls it
//! through `@vie-stack/native/pick`; `tvs` adds it to the app when tvs.config.ts lists "pick" in
//! plugins.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{
    ipc::{Request, Response},
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

include!("../../common.rs");

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_tvs_pick);

#[cfg(mobile)]
struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

/// The folder of the copies, in the app's cache.
const PICK_DIR: &str = "tvs-pick";

#[derive(Deserialize, Serialize)]
struct PickFilesArgs {
    #[serde(default)]
    multiple: bool,
    #[serde(default)]
    types: Vec<String>,
}

#[derive(Deserialize, Serialize)]
struct PickMediaArgs {
    kind: Option<String>,
    #[serde(default)]
    multiple: bool,
}

#[derive(Deserialize, Serialize)]
struct Picked {
    path: String,
    name: String,
    #[serde(rename = "type")]
    mime: String,
    size: u64,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct PickedList {
    files: Vec<Picked>,
}

#[tauri::command]
async fn pick_files<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<Vec<Picked>, String> {
    let args: PickFilesArgs = json_args(&request)?;
    let dir = new_cache_dir(&app, PICK_DIR)?;
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        let list: PickedList = native
            .0
            .run_mobile_plugin_async(
                "pickFiles",
                serde_json::json!({ "dir": dir, "multiple": args.multiple, "types": args.types }),
            )
            .await
            .map_err(native_error)?;
        Ok(list.files)
    }
    #[cfg(desktop)]
    {
        let mut dialog = rfd::AsyncFileDialog::new();
        let exts = extensions(&args.types);
        if !exts.is_empty() {
            dialog = dialog.add_filter("Files", &exts);
        }
        desktop_pick(dialog, args.multiple, &dir).await
    }
}

#[tauri::command]
async fn pick_media<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<Vec<Picked>, String> {
    let args: PickMediaArgs = json_args(&request)?;
    let kind = args.kind.clone().unwrap_or_else(|| "any".into());
    if kind != "image" && kind != "video" && kind != "any" {
        return Err(fail("BAD_INPUT", format!("kind must be image, video or any, not {kind}")));
    }
    let dir = new_cache_dir(&app, PICK_DIR)?;
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        let list: PickedList = native
            .0
            .run_mobile_plugin_async(
                "pickMedia",
                serde_json::json!({ "dir": dir, "multiple": args.multiple, "kind": kind }),
            )
            .await
            .map_err(native_error)?;
        Ok(list.files)
    }
    #[cfg(desktop)]
    {
        let types: Vec<String> = match kind.as_str() {
            "image" => vec!["image/*".into()],
            "video" => vec!["video/*".into()],
            _ => vec!["image/*".into(), "video/*".into()],
        };
        let name = if kind == "video" { "Videos" } else if kind == "image" { "Images" } else { "Images and videos" };
        let dialog = rfd::AsyncFileDialog::new().add_filter(name, &extensions(&types));
        desktop_pick(dialog, args.multiple, &dir).await
    }
}

/// The bytes of a picked copy.
#[tauri::command]
async fn read<R: Runtime>(app: AppHandle<R>, path: String) -> Result<Response, String> {
    let file = PathBuf::from(&path);
    let base = app.path().app_cache_dir().map_err(|e| fail("FAILED", e))?.join(PICK_DIR);
    let inside = match (file.canonicalize(), base.canonicalize()) {
        (Ok(f), Ok(b)) => f.starts_with(b),
        _ => false,
    };
    if !inside || !file.is_file() {
        return Err(fail("BAD_INPUT", format!("{path} is not a picked file")));
    }
    let bytes = std::fs::read(&file).map_err(|e| fail("FAILED", e))?;
    Ok(Response::new(bytes))
}

/// Deletes every picked copy.
#[tauri::command]
async fn clear<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let base = app.path().app_cache_dir().map_err(|e| fail("FAILED", e))?.join(PICK_DIR);
    if base.exists() {
        std::fs::remove_dir_all(&base).map_err(|e| fail("FAILED", e))?;
    }
    Ok(())
}

/// The extensions of a desktop dialog's filter, from MIME types and extensions.
#[cfg(desktop)]
fn extensions(types: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in types {
        let t = t.trim().to_lowercase();
        let list: Vec<&str> = if let Some(ext) = t.strip_prefix('.') {
            vec![ext]
        } else {
            match t.as_str() {
                "image/*" => vec!["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "avif"],
                "video/*" => vec!["mp4", "m4v", "mov", "webm", "mkv", "avi"],
                "audio/*" => vec!["mp3", "m4a", "aac", "wav", "ogg", "flac"],
                "text/*" => vec!["txt", "csv", "md", "json", "xml", "html"],
                _ => mime_to_ext(&t).into_iter().collect(),
            }
        };
        for e in list {
            if !out.iter().any(|o| o == e) {
                out.push(e.to_string());
            }
        }
    }
    out
}

#[cfg(desktop)]
fn mime_to_ext(mime: &str) -> Option<&'static str> {
    MIME.iter().find(|(_, m)| *m == mime).map(|(e, _)| *e)
}

/// The MIME type of a file name, by its extension.
#[allow(dead_code)]
fn mime_of(name: &str) -> String {
    let ext = std::path::Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    MIME.iter()
        .find(|(e, _)| *e == ext)
        .map(|(_, m)| m.to_string())
        .unwrap_or_else(|| "application/octet-stream".into())
}

#[allow(dead_code)]
const MIME: &[(&str, &str)] = &[
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("png", "image/png"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("heic", "image/heic"),
    ("heif", "image/heif"),
    ("avif", "image/avif"),
    ("bmp", "image/bmp"),
    ("mp4", "video/mp4"),
    ("m4v", "video/x-m4v"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("mkv", "video/x-matroska"),
    ("mp3", "audio/mpeg"),
    ("m4a", "audio/mp4"),
    ("wav", "audio/wav"),
    ("pdf", "application/pdf"),
    ("json", "application/json"),
    ("zip", "application/zip"),
    ("txt", "text/plain"),
    ("csv", "text/csv"),
    ("html", "text/html"),
];

/// Runs a desktop's open dialog and copies what the user picked into `dir`.
#[cfg(desktop)]
async fn desktop_pick(dialog: rfd::AsyncFileDialog, multiple: bool, dir: &std::path::Path) -> Result<Vec<Picked>, String> {
    let picked: Vec<PathBuf> = if multiple {
        dialog.pick_files().await.unwrap_or_default().into_iter().map(|f| f.path().to_path_buf()).collect()
    } else {
        dialog.pick_file().await.map(|f| vec![f.path().to_path_buf()]).unwrap_or_default()
    };
    let mut out = Vec::new();
    for (i, src) in picked.iter().enumerate() {
        let name = safe_name(&src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
        let sub = dir.join(i.to_string());
        std::fs::create_dir_all(&sub).map_err(|e| fail("FAILED", e))?;
        let dest = sub.join(&name);
        let size = std::fs::copy(src, &dest).map_err(|e| fail("FAILED", format!("{}: {e}", src.display())))?;
        out.push(Picked { path: dest.to_string_lossy().into_owned(), mime: mime_of(&name), name, size });
    }
    Ok(out)
}

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tvs-pick")
        .invoke_handler(tauri::generate_handler![pick_files, pick_media, read, clear])
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _app.manage(Native(_api.register_android_plugin("dev.viestack.plugins.pick", "PickPlugin")?));
            #[cfg(target_os = "ios")]
            _app.manage(Native(_api.register_ios_plugin(init_plugin_tvs_pick)?));
            Ok(())
        })
        .build()
}
