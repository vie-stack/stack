//! Local notifications. Phones (Android, iOS): the system schedules them, so they come while the
//! app is closed, and a tap opens the app; the scheduled ones are kept by the system (Android: also
//! across a restart, in the plugin's own store). Desktops (macOS, Windows, Linux) have no schedule
//! that outlives the app: they show a notification at once (`show`), and the app shows its own
//! when their time comes while it runs. A notification the user opened (tapped, clicked) is kept
//! until the page takes it (`take_opened`), and the page gets a `tvs-notification-opened` event.
//! The page calls it through `@vie-stack/native/notifications`; `tvs` adds it to the app when
//! tvs.config.ts lists "notifications" in plugins.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    ipc::Request,
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};
#[cfg(any(mobile, desktop))]
use tauri::Manager;

include!("../../common.rs");

#[cfg(desktop)]
mod desktop;

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_tvs_notifications);

#[cfg(mobile)]
struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

/// A notification to show now, or (with `at`) at a time.
#[derive(Deserialize, Serialize, Clone)]
#[allow(dead_code)]
struct Note {
    id: i32,
    title: String,
    #[serde(default)]
    body: String,
    /// The app's own text, given back when the user opens it.
    data: Option<String>,
    /// When it comes: ms since 1970 (`schedule` only).
    at: Option<i64>,
}

#[derive(Deserialize, Serialize)]
struct CancelArgs {
    ids: Vec<i32>,
}

/// The notification the user opened: its id and data.
#[derive(Deserialize, Serialize, Clone)]
#[allow(dead_code)]
struct Opened {
    id: i32,
    data: Option<String>,
}

/// The event the page gets when the user opens a notification while it runs.
#[allow(dead_code)]
const OPENED_EVENT: &str = "window.dispatchEvent(new Event('tvs-notification-opened'))";

/// "granted", "denied" or "prompt" (not asked yet).
#[tauri::command]
async fn permission<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("permission", ()).await.map_err(native_error)
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(Value::from(desktop::permission(false).await))
    }
}

/// Asks for the permission when it was not asked yet; the state after.
#[tauri::command]
async fn request_permission<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("requestPermission", ()).await.map_err(native_error)
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(Value::from(desktop::permission(true).await))
    }
}

/// Whether the system shows a scheduled notification with the app closed: phones only.
#[tauri::command]
fn can_schedule() -> bool {
    cfg!(mobile)
}

fn check(note: &Note) -> Result<(), String> {
    if note.title.trim().is_empty() {
        return Err(fail("BAD_INPUT", "a notification needs a title"));
    }
    Ok(())
}

/// Shows a notification now.
#[tauri::command]
async fn show<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<(), String> {
    let mut note: Note = json_args(&request)?;
    check(&note)?;
    note.at = None;
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("show", &note).await.map_err(native_error)?;
        Ok(())
    }
    #[cfg(desktop)]
    {
        desktop::show(&app, &note).await
    }
}

/// Has the system show a notification at `at`, with the app closed too: phones only.
#[tauri::command]
async fn schedule<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<(), String> {
    let note: Note = json_args(&request)?;
    check(&note)?;
    if note.at.is_none() {
        return Err(fail("BAD_INPUT", "schedule needs at, the time it comes"));
    }
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("schedule", &note).await.map_err(native_error)?;
        Ok(())
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Err(fail(
            "UNSUPPORTED",
            "desktops schedule no notification: show one with show() when its time comes while the app runs",
        ))
    }
}

/// Cancels scheduled notifications and removes shown ones, by id.
#[tauri::command]
async fn cancel<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<(), String> {
    let args: CancelArgs = json_args(&request)?;
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        native.0.run_mobile_plugin_async::<Value>("cancel", &args).await.map_err(native_error)?;
        Ok(())
    }
    #[cfg(desktop)]
    {
        let _ = app;
        desktop::cancel(&args.ids);
        Ok(())
    }
}

/// The notifications scheduled and still to come (none on a desktop).
#[tauri::command]
async fn scheduled<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        let list: Value = native.0.run_mobile_plugin_async("scheduled", ()).await.map_err(native_error)?;
        Ok(list.get("notifications").cloned().unwrap_or(Value::Array(vec![])))
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(Value::Array(vec![]))
    }
}

/// The notification the user opened since the last call (it launched or woke the app), once.
#[tauri::command]
async fn take_opened<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(mobile)]
    {
        let native = app.state::<Native<R>>();
        let found: Value = native.0.run_mobile_plugin_async("takeOpened", ()).await.map_err(native_error)?;
        Ok(found.get("opened").cloned().unwrap_or(Value::Null))
    }
    #[cfg(desktop)]
    {
        let opened = app.state::<desktop::OpenedState>().0.lock().map(|mut o| o.take()).unwrap_or(None);
        Ok(opened.map(|o| serde_json::to_value(o).unwrap_or(Value::Null)).unwrap_or(Value::Null))
    }
}

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tvs-notifications")
        .invoke_handler(tauri::generate_handler![
            permission,
            request_permission,
            can_schedule,
            show,
            schedule,
            cancel,
            scheduled,
            take_opened
        ])
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _app.manage(Native(_api.register_android_plugin("dev.viestack.plugins.notifications", "NotificationsPlugin")?));
            #[cfg(target_os = "ios")]
            _app.manage(Native(_api.register_ios_plugin(init_plugin_tvs_notifications)?));
            #[cfg(desktop)]
            desktop::setup(_app);
            Ok(())
        })
        .build()
}
