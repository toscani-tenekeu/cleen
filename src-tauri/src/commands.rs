//! Commands the UI calls. The scan, the picks and the deletion are decided
//! here; the Kotlin side only does what needs Android itself.

use crate::phone::Phone;
use crate::store::{self, SettingsState};
use cleen_core::{Item, Outcome, Pick, Progress, Scan, Settings};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Runtime, State};

type Res<T> = Result<T, String>;
type P<'a> = State<'a, Phone<tauri::Wry>>;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

// ---------- settings ----------

#[tauri::command]
pub fn get_settings(state: State<'_, SettingsState>) -> Settings {
    state.get()
}

#[tauri::command]
pub fn set_settings<R: Runtime>(app: AppHandle<R>, state: State<'_, SettingsState>, settings: Settings) -> Res<Settings> {
    let s = settings.normalized();
    store::save(&app, &s)?;
    state.set(s.clone());
    Ok(s)
}

#[tauri::command]
pub fn reset_settings<R: Runtime>(app: AppHandle<R>, state: State<'_, SettingsState>) -> Res<Settings> {
    let s = Settings::default();
    store::save(&app, &s)?;
    state.set(s.clone());
    Ok(s)
}

// ---------- the phone and permissions ----------

/// `{ model, sdk, total, free, root }`: the phone and its storage.
#[tauri::command]
pub async fn device_info(phone: P<'_>) -> Res<Value> {
    phone.call("deviceInfo", json!({})).await
}

/// `{ files, usage, sdk }`: all-files access and usage access.
#[tauri::command]
pub async fn permissions(phone: P<'_>) -> Res<Value> {
    phone.call("permissions", json!({})).await
}

/// Opens Android's page for all-files access; answers with the permissions after.
#[tauri::command]
pub async fn ask_files(phone: P<'_>) -> Res<Value> {
    phone.call("askFiles", json!({})).await
}

/// Opens Android's page for usage access; answers with the permissions after.
#[tauri::command]
pub async fn ask_usage(phone: P<'_>) -> Res<Value> {
    phone.call("askUsage", json!({})).await
}

// ---------- scan ----------

#[derive(Default)]
pub struct ScanState {
    progress: Mutex<Arc<Progress>>,
    result: Arc<Mutex<Option<Scan>>>,
    running: Arc<AtomicBool>,
    root: Mutex<Option<PathBuf>>,
    started: Mutex<i64>,
}

#[derive(Deserialize)]
struct Storage {
    root: String,
}

#[derive(Deserialize)]
struct Packages {
    items: Vec<String>,
}

async fn installed(phone: &P<'_>) -> Res<HashSet<String>> {
    let p: Packages = phone.call("packages", json!({})).await?;
    Ok(p.items.into_iter().collect())
}

/// Starts a scan of shared storage in the background. `scan_status` follows it.
#[tauri::command]
pub async fn scan_start(phone: P<'_>, scan: State<'_, ScanState>, settings: State<'_, SettingsState>) -> Res<()> {
    if scan.running.load(Ordering::SeqCst) {
        return Ok(());
    }
    let storage: Storage = phone.call("deviceInfo", json!({})).await?;
    let root = PathBuf::from(&storage.root);
    if std::fs::read_dir(&root).is_err() {
        return Err("Cleen can't read your files yet. Allow access to all files first.".into());
    }
    let packages = installed(&phone).await?;
    let progress = Arc::new(Progress::default());
    *lock(&scan.progress) = progress.clone();
    *lock(&scan.root) = Some(root.clone());
    *lock(&scan.started) = now_ms();
    scan.running.store(true, Ordering::SeqCst);
    let result = scan.result.clone();
    let running = scan.running.clone();
    let s = settings.get();
    std::thread::Builder::new()
        .name("cleen-scan".into())
        .spawn(move || {
            let found = cleen_core::scan(&root, &|p| packages.contains(p), &s, now_ms(), &progress);
            log::info!("scan: {} files, {} items in {} ms", found.files, found.items.len(), found.ms);
            if !progress.cancel.load(Ordering::Relaxed) {
                *lock(&result) = Some(found);
            }
            running.store(false, Ordering::SeqCst);
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    running: bool,
    stage: u8,
    files: u64,
    bytes: u64,
    has_result: bool,
}

#[tauri::command]
pub fn scan_status(scan: State<'_, ScanState>) -> ScanStatus {
    let p = lock(&scan.progress).clone();
    ScanStatus {
        running: scan.running.load(Ordering::SeqCst),
        stage: p.stage.load(Ordering::Relaxed),
        files: p.files.load(Ordering::Relaxed),
        bytes: p.bytes.load(Ordering::Relaxed),
        has_result: lock(&scan.result).is_some(),
    }
}

#[tauri::command]
pub fn scan_cancel(scan: State<'_, ScanState>) {
    lock(&scan.progress).cancel.store(true, Ordering::Relaxed);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    files: u64,
    bytes: u64,
    kinds: std::collections::BTreeMap<String, u64>,
    ms: u64,
    at: i64,
    buckets: Vec<cleen_core::Bucket>,
}

fn summary(scan: &ScanState, settings: &Settings) -> Option<Summary> {
    let r = lock(&scan.result);
    let s = r.as_ref()?;
    Some(Summary {
        files: s.files,
        bytes: s.bytes,
        kinds: s.kinds.clone(),
        ms: s.ms,
        at: *lock(&scan.started),
        buckets: cleen_core::buckets(s, settings),
    })
}

/// The last scan's totals and buckets, or null before the first scan.
#[tauri::command]
pub fn scan_summary(scan: State<'_, ScanState>, settings: State<'_, SettingsState>) -> Option<Summary> {
    summary(&scan, &settings.get())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    total: u32,
    items: Vec<Item>,
}

/// One page of a bucket's items: biggest first; duplicates set by set.
#[tauri::command]
pub fn scan_items(scan: State<'_, ScanState>, bucket: String, offset: u32, limit: u32) -> Page {
    let r = lock(&scan.result);
    let Some(s) = r.as_ref() else { return Page { total: 0, items: vec![] } };
    let mut items: Vec<&Item> = s.items.iter().filter(|i| i.bucket == bucket).collect();
    if bucket == "dupes" {
        items.sort_by(|a, b| a.group.cmp(&b.group).then(b.keep.cmp(&a.keep)).then(a.rel.cmp(&b.rel)));
    } else if bucket == "empty" {
        items.sort_by(|a, b| a.rel.to_lowercase().cmp(&b.rel.to_lowercase()));
    } else {
        items.sort_by(|a, b| b.size.cmp(&a.size).then(a.rel.cmp(&b.rel)));
    }
    let total = items.len() as u32;
    let items = items.into_iter().skip(offset as usize).take(limit.min(500) as usize).cloned().collect();
    Page { total, items }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cleaned {
    outcome: Outcome,
    summary: Option<Summary>,
}

/// Deletes what the picks name (`{ bucket: { all, except } }`). Every item is
/// checked against the safety rules again, with the apps installed right now.
#[tauri::command]
pub async fn clean(phone: P<'_>, scan: State<'_, ScanState>, settings: State<'_, SettingsState>, picks: HashMap<String, Pick>) -> Res<Cleaned> {
    if scan.running.load(Ordering::SeqCst) {
        return Err("Wait for the scan to finish.".into());
    }
    let root = lock(&scan.root).clone().ok_or("Scan first.")?;
    let packages = installed(&phone).await?;
    let chosen: Vec<Item> = {
        let r = lock(&scan.result);
        let s = r.as_ref().ok_or("Scan first.")?;
        cleen_core::resolve(s, &picks).into_iter().cloned().collect()
    };
    if chosen.is_empty() {
        return Err("Nothing is selected.".into());
    }
    let root2 = root.clone();
    let chosen2 = chosen.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let refs: Vec<&Item> = chosen2.iter().collect();
        cleen_core::delete(&root2, &refs, &|p| packages.contains(p))
    })
    .await
    .map_err(|e| e.to_string())?;
    log::info!("clean: {} deleted, {} failed, {} bytes", outcome.deleted, outcome.failed, outcome.freed);

    let gone: HashSet<&str> = outcome.removed.iter().map(String::as_str).collect();
    if let Some(s) = lock(&scan.result).as_mut() {
        s.items.retain(|i| !gone.contains(i.rel.as_str()));
    }
    // Let the gallery forget removed pictures, videos and songs.
    let media: Vec<String> = chosen
        .iter()
        .filter(|i| i.mode == cleen_core::Mode::File && gone.contains(i.rel.as_str()))
        .map(|i| root.join(&i.rel).to_string_lossy().into_owned())
        .collect();
    if !media.is_empty() {
        let _ = phone.call::<Value>("forget", json!({ "paths": media })).await;
    }
    Ok(Cleaned { outcome, summary: summary(&scan, &settings.get()) })
}

/// The full path of a file from the last scan; any other path is refused.
fn scanned_file(scan: &ScanState, rel: &str) -> Res<String> {
    let root = lock(&scan.root).clone().ok_or("Scan first.")?;
    let r = lock(&scan.result);
    let known = r.as_ref().is_some_and(|s| s.items.iter().any(|i| i.rel == rel && i.mode == cleen_core::Mode::File));
    if !known {
        return Err("That file isn't in the scan.".into());
    }
    Ok(root.join(rel).to_string_lossy().into_owned())
}

/// A small picture of a photo or video from the scan: `{ url }` (a data URL, or empty).
#[tauri::command]
pub async fn preview(phone: P<'_>, scan: State<'_, ScanState>, rel: String) -> Res<Value> {
    let path = scanned_file(&scan, &rel)?;
    phone.call("preview", json!({ "path": path })).await
}

/// Opens a file from the scan in the app that shows it, to check it before deleting.
#[tauri::command]
pub async fn open_file(phone: P<'_>, scan: State<'_, ScanState>, rel: String) -> Res<Value> {
    let path = scanned_file(&scan, &rel)?;
    phone.call("openFile", json!({ "path": path })).await
}

// ---------- apps ----------

/// Installed apps (not system apps) with their sizes, caches and last use.
#[tauri::command]
pub async fn apps(phone: P<'_>) -> Res<Value> {
    phone.call("apps", json!({})).await
}

#[tauri::command]
pub async fn app_icon(phone: P<'_>, pkg: String) -> Res<Value> {
    phone.call("appIcon", json!({ "pkg": pkg })).await
}

/// Android's own page for an app, where its cache can be cleared.
#[tauri::command]
pub async fn open_app_info(phone: P<'_>, pkg: String) -> Res<Value> {
    phone.call("openAppInfo", json!({ "pkg": pkg })).await
}

/// Android's uninstall prompt for an app: `{ removed }` once it closes.
#[tauri::command]
pub async fn uninstall(phone: P<'_>, pkg: String) -> Res<Value> {
    phone.call("uninstall", json!({ "pkg": pkg })).await
}

/// Android's own "clear all app caches" prompt (Android 11 and later).
#[tauri::command]
pub async fn clear_all_caches(phone: P<'_>) -> Res<Value> {
    phone.call("clearAllCaches", json!({})).await
}

// ---------- updates and about ----------

/// The newest release on GitHub: `{ tag, available }`.
#[tauri::command]
pub async fn check_update(phone: P<'_>) -> Res<Value> {
    phone.call("checkUpdate", json!({})).await
}

#[tauri::command]
pub async fn open_update(phone: P<'_>) -> Res<Value> {
    phone.call("openUpdate", json!({})).await
}

#[tauri::command]
pub async fn open_source(phone: P<'_>) -> Res<Value> {
    phone.call("openSource", json!({})).await
}
