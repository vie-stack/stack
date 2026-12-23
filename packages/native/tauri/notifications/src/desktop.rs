//! Desktops: a notification shown at once (macOS's UserNotifications, Windows' toasts, Linux's
//! notification server), and the one the user clicked, given to the page with its window brought
//! to the front. Nothing is scheduled: a desktop app shows its own when their time comes.

use super::{fail, Note, Opened, OPENED_EVENT};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};

/// The notification the user opened, until the page takes it.
pub struct OpenedState(pub Mutex<Option<Opened>>);

pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    app.manage(OpenedState(Mutex::new(None)));
    platform::setup(app);
}

/// Keeps what the user opened, brings the app's windows to the front and tells their pages.
#[allow(dead_code)]
fn opened<R: Runtime>(app: &AppHandle<R>, id: i32, data: Option<String>) {
    if let Ok(mut o) = app.state::<OpenedState>().0.lock() {
        *o = Some(Opened { id, data });
    }
    for (_, window) in app.webview_windows() {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.eval(OPENED_EVENT);
    }
}

/// "granted", "denied" or "prompt"; with `ask`, asks first when it was not asked yet.
pub async fn permission(ask: bool) -> &'static str {
    tauri::async_runtime::spawn_blocking(move || platform::permission(ask)).await.unwrap_or("denied")
}

pub async fn show<R: Runtime>(app: &AppHandle<R>, note: &Note) -> Result<(), String> {
    let (app, note) = (app.clone(), note.clone());
    tauri::async_runtime::spawn_blocking(move || platform::show(&app, &note))
        .await
        .map_err(|e| fail("FAILED", e))?
}

pub fn cancel(ids: &[i32]) {
    platform::cancel(ids);
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{fail, opened, Note};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AllocAnyThread};
    use objc2_foundation::{NSArray, NSBundle, NSDictionary, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
        UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use std::ptr::NonNull;
    use std::sync::{mpsc, OnceLock};
    use std::time::Duration;
    use tauri::{AppHandle, Runtime};

    /// What a click calls: `opened` with the app's handle (the delegate's class is not generic).
    type OnOpen = Box<dyn Fn(i32, Option<String>) + Send + Sync>;
    static ON_OPEN: OnceLock<OnOpen> = OnceLock::new();

    const DATA_KEY: &str = "tvs.data";

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "TvsNotificationsDelegate"]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// A notification that comes while the app is in front shows as a banner too.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                handler.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let request = response.notification().request();
                let id = request.identifier().to_string().parse::<i32>().unwrap_or(0);
                let info = request.content().userInfo();
                let key = NSString::from_str(DATA_KEY);
                let data = info.objectForKey(&key)
                    .and_then(|v| v.downcast::<NSString>().ok())
                    .map(|s| s.to_string());
                if let Some(on_open) = ON_OPEN.get() {
                    on_open(id, data);
                }
                handler.call(());
            }
        }
    );

    impl Delegate {
        fn new() -> Retained<Self> {
            let this = Self::alloc().set_ivars(());
            unsafe { msg_send![super(this), init] }
        }
    }

    /// The notification center, only in an app bundle: UserNotifications aborts a bare binary
    /// (`tauri dev`), which has no bundle to post as.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        let bundle = NSBundle::mainBundle();
        if bundle.bundleIdentifier().is_none() || !bundle.bundlePath().to_string().ends_with(".app") {
            return None;
        }
        Some(UNUserNotificationCenter::currentNotificationCenter())
    }

    pub fn setup<R: Runtime>(app: &AppHandle<R>) {
        let handle = app.clone();
        let _ = ON_OPEN.set(Box::new(move |id, data| {
            let handle2 = handle.clone();
            let _ = handle.run_on_main_thread(move || opened(&handle2, id, data));
        }));
        if let Some(center) = center() {
            let delegate = Delegate::new();
            center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            // The center holds its delegate weakly: this one lives as long as the app.
            std::mem::forget(delegate);
        }
    }

    pub fn permission(ask: bool) -> &'static str {
        let Some(center) = center() else { return "denied" };
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            let _ = tx.send(unsafe { settings.as_ref() }.authorizationStatus());
        });
        center.getNotificationSettingsWithCompletionHandler(&block);
        let status = rx.recv_timeout(Duration::from_secs(10)).unwrap_or(UNAuthorizationStatus::Denied);
        if status == UNAuthorizationStatus::Authorized || status == UNAuthorizationStatus::Provisional {
            return "granted";
        }
        if status == UNAuthorizationStatus::Denied {
            return "denied";
        }
        if !ask {
            return "prompt";
        }
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |granted: Bool, _error: *mut NSError| {
            let _ = tx.send(granted.as_bool());
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &block,
        );
        // The user answers the system's question: wait as long as they take, within reason.
        if rx.recv_timeout(Duration::from_secs(600)).unwrap_or(false) { "granted" } else { "denied" }
    }

    pub fn show<R: Runtime>(_app: &AppHandle<R>, note: &Note) -> Result<(), String> {
        let center = center().ok_or_else(|| {
            fail("UNSUPPORTED", "notifications need the app as tvs builds it (a .app bundle), not a bare binary")
        })?;
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&note.title));
        content.setBody(&NSString::from_str(&note.body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        if let Some(data) = &note.data {
            let key = NSString::from_str(DATA_KEY);
            let value = NSString::from_str(data);
            let info = NSDictionary::<NSString, NSString>::from_slices(&[&*key], &[&*value]);
            let info: Retained<NSDictionary<AnyObject, AnyObject>> = unsafe { Retained::cast_unchecked(info) };
            unsafe { content.setUserInfo(&info) };
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&note.id.to_string()),
            &content,
            None,
        );
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |error: *mut NSError| {
            let result = match unsafe { error.as_ref() } {
                None => Ok(()),
                Some(e) => Err(e.localizedDescription().to_string()),
            };
            let _ = tx.send(result);
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&block));
        match rx.recv_timeout(Duration::from_secs(10)) {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => Err(fail("FAILED", e)),
            Err(_) => Err(fail("FAILED", "the system did not answer")),
        }
    }

    pub fn cancel(ids: &[i32]) {
        let Some(center) = center() else { return };
        let names: Vec<Retained<NSString>> = ids.iter().map(|id| NSString::from_str(&id.to_string())).collect();
        let list = NSArray::from_retained_slice(&names);
        center.removePendingNotificationRequestsWithIdentifiers(&list);
        center.removeDeliveredNotificationsWithIdentifiers(&list);
    }
}

#[cfg(windows)]
mod platform {
    use super::{fail, opened, Note};
    use tauri::{AppHandle, Runtime};
    use tauri_winrt_notification::Toast;

    pub fn setup<R: Runtime>(_app: &AppHandle<R>) {}

    /// Windows asks no permission of an app: the user turns its notifications off in Settings.
    pub fn permission(_ask: bool) -> &'static str {
        "granted"
    }

    pub fn show<R: Runtime>(app: &AppHandle<R>, note: &Note) -> Result<(), String> {
        // The installed app's start menu shortcut carries its identifier as its AppUserModelID
        // (Tauri's installers); a development build is not installed and posts as PowerShell.
        let app_id = if tauri::is_dev() { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
        let (handle, id, data) = (app.clone(), note.id, note.data.clone());
        Toast::new(&app_id)
            .title(&note.title)
            .text1(&note.body)
            .on_activated(move |_| {
                let (handle2, data) = (handle.clone(), data.clone());
                let _ = handle.run_on_main_thread(move || opened(&handle2, id, data));
                Ok(())
            })
            .show()
            .map_err(|e| fail("FAILED", e))
    }

    pub fn cancel(_ids: &[i32]) {}
}

#[cfg(all(unix, not(target_os = "macos")))]
mod platform {
    use super::{fail, opened, Note};
    use tauri::{AppHandle, Runtime};

    pub fn setup<R: Runtime>(_app: &AppHandle<R>) {}

    /// The desktop's notification server asks no permission.
    pub fn permission(_ask: bool) -> &'static str {
        "granted"
    }

    pub fn show<R: Runtime>(app: &AppHandle<R>, note: &Note) -> Result<(), String> {
        let shown = notify_rust::Notification::new()
            .appname(&app.package_info().name)
            .summary(&note.title)
            .body(&note.body)
            .action("default", "default")
            .show()
            .map_err(|e| fail("FAILED", e))?;
        let (handle, id, data) = (app.clone(), note.id, note.data.clone());
        std::thread::spawn(move || {
            shown.wait_for_action(|action| {
                if action == "default" {
                    let handle2 = handle.clone();
                    let _ = handle.run_on_main_thread(move || opened(&handle2, id, data));
                }
            });
        });
        Ok(())
    }

    pub fn cancel(_ids: &[i32]) {}
}
