//! Opens a web address in the system's browser: the default browser on macOS, Windows and Linux,
//! an ACTION_VIEW intent on Android, `UIApplication.open` on iOS. Only http and https addresses,
//! never a file, a script or another app's scheme. The page calls it through
//! `@vie-stack/native/open`; `tvs` adds it to the app when tvs.config.ts lists "open" in plugins.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    ipc::Request,
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};
#[cfg(mobile)]
use tauri::Manager;

include!("../../common.rs");

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_tvs_open);

#[cfg(mobile)]
struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[derive(Deserialize, Serialize)]
struct OpenArgs {
    url: String,
}

/// Whether `url` is an http or https address with a host and no blank or control character.
fn is_web_address(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let rest = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://"));
    match rest {
        Some(rest) => {
            !rest.is_empty()
                && !rest.starts_with('/')
                && url.len() <= 8192
                && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        }
        None => false,
    }
}

/// Starts the system's opener on `url` and leaves it running (a thread reaps it).
#[cfg(desktop)]
fn open_on_desktop(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut c = std::process::Command::new("/usr/bin/open");
        c.arg(url);
        c
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        // url.dll's handler gives the address to the default browser, with no shell to quote for.
        let mut c = std::process::Command::new("rundll32.exe");
        c.arg("url.dll,FileProtocolHandler").arg(url);
        c
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut command = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    let mut child = command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| fail("FAILED", format!("the system's browser could not be started: {e}")))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
async fn open_url<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<Value, String> {
    let args: OpenArgs = json_args(&request)?;
    if !is_web_address(&args.url) {
        return Err(fail("BAD_INPUT", "open takes an http or https address"));
    }
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("openUrl", &args).await.map_err(native_error)
    }
    #[cfg(desktop)]
    {
        let _ = app;
        open_on_desktop(&args.url)?;
        Ok(serde_json::json!({}))
    }
}

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tvs-open")
        .invoke_handler(tauri::generate_handler![open_url])
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _app.manage(Native(_api.register_android_plugin("dev.viestack.plugins.open", "OpenPlugin")?));
            #[cfg(target_os = "ios")]
            _app.manage(Native(_api.register_ios_plugin(init_plugin_tvs_open)?));
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::is_web_address;

    #[test]
    fn takes_web_addresses_only() {
        assert!(is_web_address("https://example.com/a?b=c&d=e"));
        assert!(is_web_address("HTTP://example.com"));
        assert!(!is_web_address("https://"));
        assert!(!is_web_address("https:///etc/passwd"));
        assert!(!is_web_address("file:///etc/passwd"));
        assert!(!is_web_address("javascript:alert(1)"));
        assert!(!is_web_address("intent://x#Intent;end"));
        assert!(!is_web_address("https://a.com/ b"));
        assert!(!is_web_address("https://a.com/\nb"));
    }
}
