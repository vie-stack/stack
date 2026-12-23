//! The native side of `@js-stack/hot-update/tauri`: the app's web bundle is served from a verified
//! update in the app's data folder when one is active, else from the bundle built into the app.
//! The page does the rest in TypeScript (the signed manifest, the download, the SHA-256 checks);
//! this crate keeps what must work even when the page's code does not start:
//!
//! - the choice of the bundle at launch (`boot.json`), before the webview loads anything;
//! - the watchdog: a bundle on trial that does not call `ready` within `readyTimeout` is marked
//!   bad and the previous one is served again (the webviews reload); a bundle that was started
//!   `maxStarts` times without `ready` (the app was closed or crashed first) is rolled back at
//!   the next launch;
//! - a new native version (a store update) drops every downloaded bundle: the one built into
//!   the new app is newer.
//!
//! `tvs` adds it to the app when tvs.config.ts has `hotUpdate`, and wraps the app's context with
//! [`context`] so that its assets go through [`HotAssets`].

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, RwLock};
use std::time::Duration;
use tauri::{
    ipc::{InvokeBody, Request},
    plugin::{Builder, TauriPlugin},
    utils::assets::{AssetKey, AssetsIter, CspHash},
    AppHandle, Assets, Context, Manager, Runtime,
};

/// The folder of the active bundle, read by [`HotAssets`] on every request. `None`: the built-in one.
static SERVED: RwLock<Option<PathBuf>> = RwLock::new(None);
/// The plugin's state once its setup ran.
static STATE: Mutex<Option<Inner>> = Mutex::new(None);
/// Bumped by every new trial and by `ready`: a watchdog whose number is no longer current does nothing.
static TRIAL: AtomicU64 = AtomicU64::new(0);

/// The plugin's settings in tauri.conf.json (`plugins["hot-update"]`), written by `tvs`.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    /// Milliseconds a bundle on trial has to call `ready`. Default 15000.
    #[serde(default = "default_timeout")]
    ready_timeout: u64,
    /// Launches of a bundle on trial without `ready` before the next launch rolls it back. Default 2.
    #[serde(default = "default_starts")]
    max_starts: u32,
}

fn default_timeout() -> u64 {
    15000
}
fn default_starts() -> u32 {
    2
}

impl Default for Config {
    fn default() -> Self {
        Config { ready_timeout: default_timeout(), max_starts: default_starts() }
    }
}

/// Why the bundle that ran last was dropped.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RolledBack {
    from: String,
    to: Option<String>,
    /// `not-ready` (no `ready` within the timeout), `failed-starts` (too many launches without
    /// `ready`), `native-changed` (a new native version), `missing` (its folder is gone).
    reason: String,
}

/// What is kept between launches, in `<app data>/hot-update/boot.json`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Boot {
    /// The native version the bundles were downloaded under.
    native: String,
    /// The downloaded bundle served at launch; `None`: the built-in one.
    active: Option<String>,
    /// `active` has not called `ready` yet.
    trial: bool,
    /// Launches of `active` while on trial.
    starts: u32,
    /// The bundle to go back to when `active` fails; `None`: the built-in one.
    previous: Option<String>,
    /// A bundle that becomes `active` at the next launch.
    pending: Option<String>,
    /// `true`: the built-in bundle becomes active at the next launch.
    pending_builtin: bool,
    /// Bundles that failed to start: never served again.
    bad: Vec<String>,
    /// The last rollback, until the page read it.
    rolled_back: Option<RolledBack>,
}

struct Inner {
    dir: PathBuf,
    native: String,
    config: Config,
    boot: Boot,
}

impl Inner {
    fn bundle(&self, version: &str) -> PathBuf {
        self.dir.join("bundles").join(version)
    }
    fn has(&self, version: &str) -> bool {
        self.bundle(version).join(".complete").is_file()
    }
    fn save(&self) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(&self.boot).map_err(|e| fail("FAILED", e))?;
        let tmp = self.dir.join("boot.json.tmp");
        fs::write(&tmp, text).map_err(|e| fail("FAILED", e))?;
        fs::rename(&tmp, self.dir.join("boot.json")).map_err(|e| fail("FAILED", e))
    }
    fn serve(&self) {
        let dir = self.boot.active.as_ref().map(|v| self.bundle(v));
        *SERVED.write().unwrap() = dir;
    }
}

/// Marks `active` bad and goes back to `previous` (or the built-in bundle). Pure: no files.
pub fn roll_back(boot: &mut Boot, reason: &str, has: &dyn Fn(&str) -> bool) {
    let Some(from) = boot.active.take() else { return };
    if !boot.bad.contains(&from) {
        boot.bad.push(from.clone());
    }
    let to = boot.previous.take().filter(|p| has(p) && !boot.bad.contains(p));
    boot.active = to.clone();
    boot.trial = false;
    boot.starts = 0;
    boot.rolled_back = Some(RolledBack { from, to, reason: reason.into() });
}

/// The launch choice, before the webview loads (pure: `has` says which bundles are complete).
/// Returns whether the chosen bundle is on trial (the watchdog then runs).
pub fn launch(boot: &mut Boot, native: &str, max_starts: u32, has: &dyn Fn(&str) -> bool) -> bool {
    if boot.native != native {
        let from = boot.active.take().or(boot.pending.take());
        *boot = Boot { native: native.into(), ..Boot::default() };
        if let Some(from) = from {
            boot.rolled_back = Some(RolledBack { from, to: None, reason: "native-changed".into() });
        }
        return false;
    }
    if boot.pending_builtin {
        boot.pending_builtin = false;
        boot.pending = None;
        boot.active = None;
        boot.previous = None;
        boot.trial = false;
        boot.starts = 0;
    }
    if let Some(next) = boot.pending.take() {
        if has(&next) && !boot.bad.contains(&next) && boot.active.as_deref() != Some(next.as_str()) {
            if !boot.trial {
                boot.previous = boot.active.take();
            }
            boot.active = Some(next);
            boot.trial = true;
            boot.starts = 0;
        }
    }
    if let Some(active) = boot.active.clone() {
        if !has(&active) {
            boot.active = None;
            let to = boot.previous.take().filter(|p| has(p));
            boot.active = to.clone();
            boot.trial = false;
            boot.starts = 0;
            boot.rolled_back = Some(RolledBack { from: active, to, reason: "missing".into() });
        }
    }
    if boot.active.is_some() && boot.trial {
        if boot.starts >= max_starts {
            roll_back(boot, "failed-starts", has);
            return false;
        }
        boot.starts += 1;
        return true;
    }
    false
}

/// A version as a folder name: letters, digits, `.`, `_`, `+`, `-`.
fn check_version(v: &str) -> Result<(), String> {
    let ok = !v.is_empty()
        && v != "."
        && v != ".."
        && v.len() <= 64
        && v.chars().all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c));
    if ok { Ok(()) } else { Err(fail("BAD_INPUT", format!("\"{v}\" is not a version"))) }
}

/// A relative path of a bundle's file: `/`-separated parts, none empty, `.` or `..`.
fn check_path(p: &str) -> Result<PathBuf, String> {
    let bad = p.is_empty()
        || p.starts_with('/')
        || p.contains('\\')
        || p.contains(':')
        || p.split('/').any(|s| s.is_empty() || s == "." || s == ".." || s.chars().any(|c| c.is_control()));
    if bad {
        return Err(fail("BAD_INPUT", format!("\"{p}\" is not a path of the bundle")));
    }
    Ok(p.split('/').collect())
}

fn fail(code: &str, message: impl std::fmt::Display) -> String {
    format!("{code}: {message}")
}

fn with<T>(f: impl FnOnce(&mut Inner) -> Result<T, String>) -> Result<T, String> {
    let mut guard = STATE.lock().unwrap();
    let inner = guard.as_mut().ok_or_else(|| fail("FAILED", "the hot-update plugin did not start"))?;
    f(inner)
}

fn header(request: &Request<'_>, name: &str) -> Option<String> {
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

fn body_bytes(request: &Request<'_>) -> Option<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Some(bytes.clone()),
        InvokeBody::Json(Value::Array(items)) => {
            items.iter().map(|v| v.as_u64().filter(|n| *n < 256).map(|n| n as u8)).collect()
        }
        _ => None,
    }
}

fn json_args<T: serde::de::DeserializeOwned>(request: &Request<'_>) -> Result<T, String> {
    match request.body() {
        InvokeBody::Json(value) => serde_json::from_value(value.clone()).map_err(|e| fail("BAD_INPUT", e)),
        _ => Err(fail("BAD_INPUT", "the call takes JSON arguments")),
    }
}

fn list_bundles(inner: &Inner) -> Vec<String> {
    let mut out: Vec<String> = fs::read_dir(inner.dir.join("bundles"))
        .map(|rd| rd.flatten().filter_map(|e| e.file_name().into_string().ok()).collect())
        .unwrap_or_default();
    out.retain(|v| inner.has(v));
    out.sort();
    out
}

/// What the page needs to decide: versions, the bundles kept, and the last rollback (read once).
#[tauri::command]
async fn state<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    with(|inner| {
        let rolled = inner.boot.rolled_back.take();
        if rolled.is_some() {
            inner.save()?;
        }
        Ok(json!({
            "app": app.config().identifier,
            "native": inner.native,
            "active": inner.boot.active,
            "trial": inner.boot.trial,
            "previous": inner.boot.previous,
            "pending": inner.boot.pending,
            "bad": inner.boot.bad,
            "stored": list_bundles(inner),
            "rolledBack": rolled,
            "dev": tauri::is_dev(),
        }))
    })
}

/// Writes one verified file of a bundle (the body: its bytes) into the bundle's staging folder.
#[tauri::command]
async fn stage(request: Request<'_>) -> Result<(), String> {
    let version = header(&request, "x-hot-version").unwrap_or_default();
    let path = header(&request, "x-hot-path").unwrap_or_default();
    check_version(&version)?;
    let rel = check_path(&path)?;
    let bytes = body_bytes(&request).ok_or_else(|| fail("BAD_INPUT", "stage takes the file's bytes"))?;
    let dir = with(|inner| Ok(inner.dir.join("staging").join(&version)))?;
    let file = dir.join(rel);
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| fail("FAILED", e))?;
    }
    fs::write(&file, bytes).map_err(|e| fail("FAILED", format!("{}: {e}", file.display())))
}

#[derive(Deserialize)]
struct CommitArgs {
    version: String,
    entry: String,
}

/// Makes a staged bundle complete: it moves to `bundles/<version>`, ready to be applied.
#[tauri::command]
async fn commit(request: Request<'_>) -> Result<(), String> {
    let args: CommitArgs = json_args(&request)?;
    check_version(&args.version)?;
    let entry = check_path(&args.entry)?;
    with(|inner| {
        let staged = inner.dir.join("staging").join(&args.version);
        if !staged.join(&entry).is_file() {
            return Err(fail("BAD_INPUT", format!("the staged bundle {} has no {}", args.version, args.entry)));
        }
        fs::write(staged.join(".complete"), b"").map_err(|e| fail("FAILED", e))?;
        let target = inner.bundle(&args.version);
        if inner.boot.active.as_deref() == Some(args.version.as_str()) && inner.has(&args.version) {
            // The bundle being served is not replaced under the page.
            let _ = fs::remove_dir_all(&staged);
            return Ok(());
        }
        let _ = fs::remove_dir_all(&target);
        fs::create_dir_all(inner.dir.join("bundles")).map_err(|e| fail("FAILED", e))?;
        fs::rename(&staged, &target).map_err(|e| fail("FAILED", e))
    })
}

#[derive(Deserialize)]
struct VersionArgs {
    version: String,
}

/// Drops a staged bundle (a download that failed).
#[tauri::command]
async fn discard(request: Request<'_>) -> Result<(), String> {
    let args: VersionArgs = json_args(&request)?;
    check_version(&args.version)?;
    with(|inner| {
        let _ = fs::remove_dir_all(inner.dir.join("staging").join(&args.version));
        Ok(())
    })
}

#[derive(Deserialize)]
struct ApplyArgs {
    /// A complete bundle, or `None` for the built-in one.
    version: Option<String>,
    /// `true`: serve it from now on (the page reloads next); `false`: from the next launch.
    now: bool,
}

/// Switches to a bundle now (it starts on trial, under the watchdog) or at the next launch.
#[tauri::command]
async fn apply<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<(), String> {
    let args: ApplyArgs = json_args(&request)?;
    let watch = with(|inner| {
        match &args.version {
            None => {
                inner.boot.pending = None;
                if args.now {
                    inner.boot.active = None;
                    inner.boot.previous = None;
                    inner.boot.trial = false;
                    inner.boot.starts = 0;
                    inner.boot.pending_builtin = false;
                    inner.serve();
                } else {
                    inner.boot.pending_builtin = true;
                }
                inner.save()?;
                Ok(None)
            }
            Some(v) => {
                check_version(v)?;
                if !inner.has(v) {
                    return Err(fail("BAD_INPUT", format!("bundle {v} is not complete")));
                }
                if inner.boot.bad.contains(v) {
                    return Err(fail("BAD_INPUT", format!("bundle {v} failed to start before")));
                }
                inner.boot.pending_builtin = false;
                if !args.now {
                    inner.boot.pending = Some(v.clone());
                    inner.save()?;
                    return Ok(None);
                }
                inner.boot.pending = None;
                if inner.boot.active.as_deref() != Some(v.as_str()) {
                    if !inner.boot.trial {
                        inner.boot.previous = inner.boot.active.take();
                    }
                    inner.boot.active = Some(v.clone());
                }
                inner.boot.trial = true;
                inner.boot.starts = 1;
                inner.save()?;
                inner.serve();
                Ok(Some((v.clone(), inner.config.ready_timeout)))
            }
        }
    })?;
    if let Some((version, timeout)) = watch {
        watchdog(app, version, timeout);
    }
    Ok(())
}

/// The running bundle works: its trial ends, and bundles no longer needed are deleted.
#[tauri::command]
async fn ready() -> Result<(), String> {
    TRIAL.fetch_add(1, Ordering::SeqCst);
    with(|inner| {
        if inner.boot.trial {
            inner.boot.trial = false;
            inner.boot.starts = 0;
            inner.save()?;
        }
        let keep = [inner.boot.active.clone(), inner.boot.previous.clone(), inner.boot.pending.clone()];
        for v in list_all(&inner.dir.join("bundles")) {
            if !keep.iter().any(|k| k.as_deref() == Some(v.as_str())) {
                let _ = fs::remove_dir_all(inner.bundle(&v));
            }
        }
        Ok(())
    })
}

fn list_all(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .map(|rd| rd.flatten().filter_map(|e| e.file_name().into_string().ok()).collect())
        .unwrap_or_default()
}

/// Rolls `version` back if it is still on trial when `timeout` ms have passed, and reloads the webviews.
fn watchdog<R: Runtime>(app: AppHandle<R>, version: String, timeout: u64) {
    if timeout == 0 {
        return;
    }
    let trial = TRIAL.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(timeout));
        if TRIAL.load(Ordering::SeqCst) != trial {
            return;
        }
        let rolled = with(|inner| {
            if !inner.boot.trial || inner.boot.active.as_deref() != Some(version.as_str()) {
                return Ok(false);
            }
            let dir = inner.dir.clone();
            roll_back(&mut inner.boot, "not-ready", &|v| dir.join("bundles").join(v).join(".complete").is_file());
            inner.save()?;
            inner.serve();
            Ok(true)
        });
        if rolled == Ok(true) {
            for webview in app.webview_windows().values() {
                let _ = webview.eval("location.reload()");
            }
        }
    });
}

/// The app's assets: the active bundle's files when one is served, else the built-in ones.
pub struct HotAssets<R: Runtime> {
    builtin: Box<dyn Assets<R>>,
}

impl<R: Runtime> Assets<R> for HotAssets<R> {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let served = SERVED.read().unwrap().clone();
        match served {
            None => self.builtin.get(key),
            Some(dir) => {
                let rel = key.as_ref().trim_start_matches('/');
                let path = check_path(rel).ok()?;
                fs::read(dir.join(path)).ok().map(Cow::Owned)
            }
        }
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.builtin.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.builtin.csp_hashes(html_path)
    }
}

struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// The app's context with its assets served through [`HotAssets`]: `tvs` writes
/// `.run(plugins::context(tauri::generate_context!()))`, which calls it.
pub fn context<R: Runtime>(mut context: Context<R>) -> Context<R> {
    let builtin = context.set_assets(Box::new(NoAssets));
    context.set_assets(Box::new(HotAssets { builtin }));
    context
}

/// The plugin, as `tvs` adds it in src/plugins.rs.
pub fn init<R: Runtime>() -> TauriPlugin<R, Option<Config>> {
    Builder::<R, Option<Config>>::new("hot-update")
        .invoke_handler(tauri::generate_handler![state, stage, commit, discard, apply, ready])
        .setup(|app, api| {
            let config = api.config().clone().unwrap_or_default();
            let dir = app.path().app_data_dir()?.join("hot-update");
            fs::create_dir_all(dir.join("bundles"))?;
            let _ = fs::remove_dir_all(dir.join("staging"));
            let native = app.package_info().version.to_string();
            let mut boot: Boot = fs::read(dir.join("boot.json"))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_else(|| Boot { native: native.clone(), ..Boot::default() });
            if boot.native != native {
                for v in list_all(&dir.join("bundles")) {
                    let _ = fs::remove_dir_all(dir.join("bundles").join(v));
                }
            }
            let bundles = dir.join("bundles");
            let trial = launch(&mut boot, &native, config.max_starts, &|v| {
                bundles.join(v).join(".complete").is_file()
            });
            let inner = Inner { dir, native, config: config.clone(), boot };
            inner.save()?;
            inner.serve();
            let active = inner.boot.active.clone();
            *STATE.lock().unwrap() = Some(inner);
            if let (true, Some(version)) = (trial, active) {
                watchdog(app.clone(), version, config.ready_timeout);
            }
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(_: &str) -> bool {
        true
    }

    fn boot(active: Option<&str>, trial: bool, starts: u32, previous: Option<&str>) -> Boot {
        Boot {
            native: "1.0.0".into(),
            active: active.map(Into::into),
            trial,
            starts,
            previous: previous.map(Into::into),
            ..Boot::default()
        }
    }

    #[test]
    fn a_pending_bundle_starts_on_trial_with_the_old_one_as_previous() {
        let mut b = boot(Some("1.1.0"), false, 0, None);
        b.pending = Some("1.2.0".into());
        assert!(launch(&mut b, "1.0.0", 2, &all));
        assert_eq!(b.active.as_deref(), Some("1.2.0"));
        assert_eq!(b.previous.as_deref(), Some("1.1.0"));
        assert_eq!((b.trial, b.starts), (true, 1));
    }

    #[test]
    fn too_many_starts_without_ready_roll_back_to_the_previous_bundle() {
        let mut b = boot(Some("1.2.0"), true, 2, Some("1.1.0"));
        assert!(!launch(&mut b, "1.0.0", 2, &all));
        assert_eq!(b.active.as_deref(), Some("1.1.0"));
        assert_eq!(b.bad, vec!["1.2.0".to_string()]);
        assert_eq!(b.rolled_back.unwrap().reason, "failed-starts");
    }

    #[test]
    fn a_new_native_version_serves_the_built_in_bundle() {
        let mut b = boot(Some("1.2.0"), false, 0, Some("1.1.0"));
        assert!(!launch(&mut b, "2.0.0", 2, &all));
        assert_eq!(b.active, None);
        assert_eq!(b.native, "2.0.0");
        assert_eq!(b.rolled_back.unwrap().reason, "native-changed");
    }

    #[test]
    fn a_missing_bundle_falls_back_to_the_previous_one() {
        let mut b = boot(Some("1.2.0"), false, 0, Some("1.1.0"));
        launch(&mut b, "1.0.0", 2, &|v| v == "1.1.0");
        assert_eq!(b.active.as_deref(), Some("1.1.0"));
    }

    #[test]
    fn a_rollback_never_goes_to_a_bad_bundle() {
        let mut b = boot(Some("1.2.0"), true, 1, Some("1.1.0"));
        b.bad = vec!["1.1.0".into()];
        roll_back(&mut b, "not-ready", &all);
        assert_eq!(b.active, None);
    }

    #[test]
    fn paths_and_versions_stay_inside_the_bundle() {
        assert!(check_path("assets/a.js").is_ok());
        for p in ["", "/a", "../a", "a/../b", "a//b", "a\\b", "c:/a", "./a"] {
            assert!(check_path(p).is_err(), "{p}");
        }
        assert!(check_version("1.4.2-beta.1").is_ok());
        for v in ["", ".", "..", "1/2", "a b"] {
            assert!(check_version(v).is_err(), "{v}");
        }
    }
}
