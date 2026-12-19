// Shared by the plugin crates of @vie-stack/native (each includes it with `include!`): file names,
// the app's folders, and errors as "CODE: message" strings, which the JavaScript side reads.

// Full paths only: the including crate has its own `use` lines.

/// An error the page gets as a `NativeError` with this code.
#[allow(dead_code)]
fn fail(code: &str, message: impl std::fmt::Display) -> String {
    format!("{code}: {message}")
}

/// The error a Kotlin or Swift call rejected with, keeping its code.
#[cfg(mobile)]
#[allow(dead_code)]
fn native_error(e: tauri::plugin::mobile::PluginInvokeError) -> String {
    match e {
        tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => fail(
            r.code.as_deref().unwrap_or("FAILED"),
            r.message.unwrap_or_else(|| "the system call failed".into()),
        ),
        other => fail("FAILED", other),
    }
}

/// A header of a call with bytes, percent-decoded.
#[allow(dead_code)]
fn header(request: &tauri::ipc::Request<'_>, name: &str) -> Option<String> {
    let raw = request.headers().get(name)?.to_str().ok()?;
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(b) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    Some(String::from_utf8_lossy(&out).into_owned())
}

/// A file name without folders or characters file systems refuse.
#[allow(dead_code)]
fn safe_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_start_matches('.').to_string();
    if clean.is_empty() { "file".into() } else { clean }
}

/// A new folder in the app's cache, under `sub`.
#[allow(dead_code)]
fn new_cache_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>, sub: &str) -> Result<std::path::PathBuf, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let base = tauri::Manager::path(app).app_cache_dir().map_err(|e| fail("FAILED", e))?;
    let dir = base.join(sub).join(format!("{stamp:x}"));
    std::fs::create_dir_all(&dir).map_err(|e| fail("FAILED", format!("{}: {e}", dir.display())))?;
    Ok(dir)
}

/// Whether `path` is a file of the app: in its cache, data or temporary folders.
#[allow(dead_code)]
fn is_app_file<R: tauri::Runtime>(app: &tauri::AppHandle<R>, path: &std::path::Path) -> bool {
    let Ok(file) = path.canonicalize() else { return false };
    let resolver = tauri::Manager::path(app);
    let bases = [
        resolver.app_cache_dir().ok(),
        resolver.app_data_dir().ok(),
        resolver.app_local_data_dir().ok(),
        resolver.temp_dir().ok(),
    ];
    bases
        .into_iter()
        .flatten()
        .filter_map(|b| b.canonicalize().ok())
        .any(|b| file.starts_with(b))
}

/// The bytes of a call with data: a raw body, or (where the webview's IPC sends JSON, as on
/// Android) an array of numbers. `None` for any other body.
#[allow(dead_code)]
fn body_bytes(request: &tauri::ipc::Request<'_>) -> Option<Vec<u8>> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Some(bytes.clone()),
        tauri::ipc::InvokeBody::Json(serde_json::Value::Array(items)) => {
            items.iter().map(|v| v.as_u64().filter(|n| *n < 256).map(|n| n as u8)).collect()
        }
        _ => None,
    }
}

/// The JSON body of a call as `T` (the page sends the options as the whole body).
#[allow(dead_code)]
fn json_args<T: serde::de::DeserializeOwned>(request: &tauri::ipc::Request<'_>) -> Result<T, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Json(value) => serde_json::from_value(value.clone()).map_err(|e| fail("BAD_INPUT", e)),
        _ => Err(fail("BAD_INPUT", "the call takes JSON options")),
    }
}
