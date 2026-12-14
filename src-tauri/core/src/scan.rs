//! The scan of shared storage, and the deletion of what the user picked from it.
//! Plain `std::fs`, so the same code runs on the phone (with all-files access)
//! and in `cargo test` on a temporary folder.

use crate::rules::{self, check_target, Mode};
use crate::settings::Settings;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::time::{Instant, UNIX_EPOCH};

/// One thing that can be cleaned: a file, or a folder (see `Mode`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: u32,
    /// "thumbnails", "temp", "logs", "apks", "empty", "appcache", "residual",
    /// "large", "old", "dupes" or "chat.<app>.<type>".
    pub bucket: String,
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub mtime_ms: i64,
    pub mode: Mode,
    /// Files inside a folder item; 1 for a file.
    pub count: u32,
    /// Duplicates: the set this copy belongs to (from 1), and whether it's the copy that stays.
    pub group: u32,
    pub keep: bool,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub items: Vec<Item>,
    pub files: u64,
    pub bytes: u64,
    /// Bytes per kind of file: images, videos, audio, docs, archives, apks, other.
    pub kinds: BTreeMap<String, u64>,
    pub ms: u64,
}

/// Live progress of a running scan, read by the UI while it runs.
#[derive(Default)]
pub struct Progress {
    pub files: AtomicU64,
    pub bytes: AtomicU64,
    /// 0 idle, 1 listing files, 2 comparing duplicates, 3 done.
    pub stage: AtomicU8,
    pub cancel: AtomicBool,
}

fn mtime_ms(m: &fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

struct FileRec {
    rel: String,
    size: u64,
    mtime: i64,
}

#[derive(Default)]
struct Agg {
    size: u64,
    count: u32,
    mtime: i64,
}

impl Agg {
    fn add(&mut self, f: &FileRec) {
        self.size += f.size;
        self.count += 1;
        self.mtime = self.mtime.max(f.mtime);
    }
}

fn name_of(rel: &str) -> String {
    rel.rsplit('/').next().unwrap_or(rel).to_string()
}

/// Walks `root` (never following links) and sorts every file into the buckets.
pub fn scan(root: &Path, installed: &dyn Fn(&str) -> bool, settings: &Settings, now_ms: i64, progress: &Progress) -> Scan {
    let started = Instant::now();
    progress.stage.store(1, Ordering::Relaxed);
    let mut files: Vec<FileRec> = Vec::new();
    let mut dirs: Vec<String> = Vec::new();
    let mut stack: Vec<String> = vec![String::new()];
    while let Some(rel) = stack.pop() {
        if progress.cancel.load(Ordering::Relaxed) {
            break;
        }
        let dir = if rel.is_empty() { root.to_path_buf() } else { root.join(&rel) };
        let Ok(read) = fs::read_dir(&dir) else { continue };
        for entry in read.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let child = if rel.is_empty() { name } else { format!("{rel}/{name}") };
            let Ok(meta) = entry.path().symlink_metadata() else { continue };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                dirs.push(child.clone());
                stack.push(child);
            } else if meta.is_file() {
                progress.files.fetch_add(1, Ordering::Relaxed);
                progress.bytes.fetch_add(meta.len(), Ordering::Relaxed);
                files.push(FileRec { rel: child, size: meta.len(), mtime: mtime_ms(&meta) });
            }
        }
    }

    let mut out = Scan::default();
    let mut items: Vec<Item> = Vec::new();
    let push = |items: &mut Vec<Item>, bucket: &str, rel: &str, size: u64, mtime: i64, mode: Mode, count: u32| {
        items.push(Item {
            id: items.len() as u32 + 1,
            bucket: bucket.to_string(),
            rel: rel.to_string(),
            name: name_of(rel),
            size,
            mtime_ms: mtime,
            mode,
            count,
            group: 0,
            keep: false,
        });
    };

    // Folders with a file somewhere inside.
    let mut full: HashSet<String> = HashSet::new();
    let mut thumbs: BTreeMap<String, Agg> = BTreeMap::new();
    let mut caches: BTreeMap<String, Agg> = BTreeMap::new();
    let mut residual: BTreeMap<String, Agg> = BTreeMap::new();
    let mut by_size: HashMap<u64, Vec<usize>> = HashMap::new();
    let large_min = settings.large_min_mb * 1024 * 1024;

    for (i, f) in files.iter().enumerate() {
        out.files += 1;
        out.bytes += f.size;
        let name = name_of(&f.rel);
        *out.kinds.entry(rules::file_kind(&name).to_string()).or_default() += f.size;
        let mut p = f.rel.as_str();
        while let Some((parent, _)) = p.rsplit_once('/') {
            if !full.insert(parent.to_string()) {
                break;
            }
            p = parent;
        }

        if let Some((dir, _)) = rules::residual_dir(&f.rel, installed) {
            residual.entry(dir).or_default().add(f);
            continue;
        }
        if let Some(dir) = rules::app_cache_dir(&f.rel) {
            caches.entry(dir).or_default().add(f);
            continue;
        }
        if let Some(dir) = rules::thumbnails_dir(&f.rel) {
            thumbs.entry(dir).or_default().add(f);
            continue;
        }
        if let Some(j) = rules::junk_file(&f.rel, f.mtime, now_ms) {
            push(&mut items, j.id(), &f.rel, f.size, f.mtime, Mode::File, 1);
        }
        if let Some((app, kind)) = rules::chat_media(&f.rel) {
            push(&mut items, &format!("chat.{app}.{kind}"), &f.rel, f.size, f.mtime, Mode::File, 1);
        }
        if f.size >= large_min && rules::can_list_large(&f.rel) {
            push(&mut items, "large", &f.rel, f.size, f.mtime, Mode::File, 1);
        }
        if rules::is_old_download(&f.rel, f.mtime, now_ms, settings.old_days) {
            push(&mut items, "old", &f.rel, f.size, f.mtime, Mode::File, 1);
        }
        if rules::can_list_duplicate(&f.rel, f.size) {
            by_size.entry(f.size).or_default().push(i);
        }
    }

    for (dir, a) in thumbs {
        push(&mut items, "thumbnails", &dir, a.size, a.mtime, Mode::Contents, a.count);
    }
    for (dir, a) in caches {
        push(&mut items, "appcache", &dir, a.size, a.mtime, Mode::Contents, a.count);
    }
    for (dir, a) in residual {
        push(&mut items, "residual", &dir, a.size, a.mtime, Mode::Tree, a.count);
    }

    // Empty folders: only the outermost one of a chain is listed.
    let ok_empty = |d: &str| !full.contains(d) && check_target(d, Mode::Empty, installed).is_ok();
    for d in &dirs {
        if !ok_empty(d) {
            continue;
        }
        let parent_listed = d.rsplit_once('/').is_some_and(|(p, _)| ok_empty(p));
        if !parent_listed {
            push(&mut items, "empty", d, 0, 0, Mode::Empty, 0);
        }
    }

    // Duplicates: same size, then same first 64 KB, then same content.
    progress.stage.store(2, Ordering::Relaxed);
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut sizes: Vec<(&u64, &Vec<usize>)> = by_size.iter().filter(|(_, v)| v.len() > 1).collect();
    sizes.sort_by(|a, b| b.0.cmp(a.0));
    for (&size, idx) in sizes {
        if progress.cancel.load(Ordering::Relaxed) {
            break;
        }
        let mut by_head: HashMap<u64, Vec<usize>> = HashMap::new();
        for &i in idx {
            if let Some(h) = head_hash(&root.join(&files[i].rel)) {
                by_head.entry(h).or_default().push(i);
            }
        }
        for (_, same) in by_head.into_iter().filter(|(_, v)| v.len() > 1) {
            if size <= HEAD {
                groups.push(same);
                continue;
            }
            let mut by_full: HashMap<u128, Vec<usize>> = HashMap::new();
            for i in same {
                if let Some(h) = full_hash(&root.join(&files[i].rel)) {
                    by_full.entry(h).or_default().push(i);
                }
            }
            groups.extend(by_full.into_values().filter(|v| v.len() > 1));
        }
    }
    groups.sort_by(|a, b| files[b[0]].size.cmp(&files[a[0]].size).then_with(|| files[a[0]].rel.cmp(&files[b[0]].rel)));
    for (g, mut set) in groups.into_iter().enumerate() {
        set.sort_by(|a, b| files[*a].rel.cmp(&files[*b].rel));
        let copies: Vec<(&str, i64)> = set.iter().map(|&i| (files[i].rel.as_str(), files[i].mtime)).collect();
        let k = rules::keeper(&copies, settings.keep);
        for (n, &i) in set.iter().enumerate() {
            let f = &files[i];
            push(&mut items, "dupes", &f.rel, f.size, f.mtime, Mode::File, 1);
            let last = items.last_mut().unwrap();
            last.group = g as u32 + 1;
            last.keep = n == k;
        }
    }

    out.items = items;
    out.ms = started.elapsed().as_millis() as u64;
    progress.stage.store(3, Ordering::Relaxed);
    out
}

const HEAD: u64 = 64 * 1024;

fn head_hash(p: &Path) -> Option<u64> {
    let mut f = fs::File::open(p).ok()?;
    let mut buf = vec![0u8; HEAD as usize];
    let mut n = 0;
    while n < buf.len() {
        match f.read(&mut buf[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(_) => return None,
        }
    }
    Some(xxhash_rust::xxh3::xxh3_64(&buf[..n]))
}

fn full_hash(p: &Path) -> Option<u128> {
    let mut f = fs::File::open(p).ok()?;
    let mut h = xxhash_rust::xxh3::Xxh3::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        match f.read(&mut buf) {
            Ok(0) => break,
            Ok(k) => h.update(&buf[..k]),
            Err(_) => return None,
        }
    }
    Some(h.digest128())
}

// ---------- buckets and selection ----------

/// What the user picked in one bucket: everything but `except`, or only `except`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Pick {
    pub all: bool,
    pub except: Vec<u32>,
}

impl Pick {
    pub fn has(&self, id: u32) -> bool {
        self.all != self.except.contains(&id)
    }
}

/// One bucket's totals and its pick before the user changes anything.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    pub id: String,
    pub count: u32,
    /// Bytes that can be freed (for duplicates, every copy but the ones that stay).
    pub bytes: u64,
    /// Bytes of every item, kept copies included.
    pub all: u64,
    /// Bytes the default pick would free.
    pub ready: u64,
    pub pick: Pick,
    /// The size of each item in `pick.except`, in the same order.
    pub except_sizes: Vec<u64>,
}

/// Junk is ticked by default (APKs as the settings say); everything else waits for the user.
/// Duplicates: every copy but the one that stays.
pub fn default_pick(bucket: &str, items: &[&Item], settings: &Settings) -> Pick {
    match bucket {
        "thumbnails" | "temp" | "logs" | "empty" | "appcache" | "residual" => Pick { all: true, except: vec![] },
        "apks" => Pick { all: settings.select_apks, except: vec![] },
        "dupes" => Pick { all: true, except: items.iter().filter(|i| i.keep).map(|i| i.id).collect() },
        _ => Pick::default(),
    }
}

pub fn buckets(scan: &Scan, settings: &Settings) -> Vec<Bucket> {
    let mut by: BTreeMap<&str, Vec<&Item>> = BTreeMap::new();
    for i in &scan.items {
        by.entry(i.bucket.as_str()).or_default().push(i);
    }
    by.into_iter()
        .map(|(id, items)| {
            let pick = default_pick(id, &items, settings);
            let bytes = if id == "dupes" { items.iter().filter(|i| !i.keep).map(|i| i.size).sum() } else { items.iter().map(|i| i.size).sum() };
            let all = items.iter().map(|i| i.size).sum();
            let ready = items.iter().filter(|i| pick.has(i.id)).map(|i| i.size).sum();
            let except_sizes = pick.except.iter().map(|e| items.iter().find(|i| i.id == *e).map(|i| i.size).unwrap_or(0)).collect();
            Bucket { id: id.to_string(), count: items.len() as u32, bytes, all, ready, pick, except_sizes }
        })
        .collect()
}

/// The items the picks name, each path once. A set of duplicates always keeps
/// one copy: if every copy is picked, the one marked to stay is left out.
pub fn resolve<'a>(scan: &'a Scan, picks: &HashMap<String, Pick>) -> Vec<&'a Item> {
    let mut chosen: Vec<&Item> = scan.items.iter().filter(|i| picks.get(&i.bucket).is_some_and(|p| p.has(i.id))).collect();
    let mut total: HashMap<u32, usize> = HashMap::new();
    let mut picked: HashMap<u32, usize> = HashMap::new();
    for i in scan.items.iter().filter(|i| i.bucket == "dupes") {
        *total.entry(i.group).or_default() += 1;
    }
    // A duplicate picked in another bucket (as a large file, say) counts as picked too.
    let picked_paths: HashSet<&str> = chosen.iter().map(|i| i.rel.as_str()).collect();
    for i in scan.items.iter().filter(|i| i.bucket == "dupes" && picked_paths.contains(i.rel.as_str())) {
        *picked.entry(i.group).or_default() += 1;
    }
    let whole: HashSet<u32> = picked.iter().filter(|(g, n)| total.get(g) == Some(n)).map(|(g, _)| *g).collect();
    if !whole.is_empty() {
        let spare: HashSet<&str> =
            scan.items.iter().filter(|i| i.bucket == "dupes" && i.keep && whole.contains(&i.group)).map(|i| i.rel.as_str()).collect();
        chosen.retain(|i| !spare.contains(i.rel.as_str()));
    }
    let mut seen = HashSet::new();
    chosen.retain(|i| seen.insert(i.rel.clone()));
    chosen
}

// ---------- deleting ----------

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub deleted: u32,
    pub freed: u64,
    pub failed: u32,
    /// Paths (relative) that are gone, for the UI and the media library.
    pub removed: Vec<String>,
    /// Why the first failed item was left, for the message.
    pub first_error: Option<String>,
}

fn remove_children(dir: &Path) -> std::io::Result<()> {
    for e in fs::read_dir(dir)? {
        let e = e?;
        let p = e.path();
        let t = p.symlink_metadata()?.file_type();
        if t.is_dir() {
            fs::remove_dir_all(&p)?;
        } else {
            fs::remove_file(&p)?;
        }
    }
    Ok(())
}

/// Removes the empty folders of `dir` bottom up; stops if a file turns up.
fn remove_empty(dir: &Path) -> std::io::Result<()> {
    let mut subs = Vec::new();
    for e in fs::read_dir(dir)? {
        let e = e?;
        let t = e.path().symlink_metadata()?.file_type();
        if !t.is_dir() {
            return Err(std::io::Error::other("it isn't empty any more"));
        }
        subs.push(e.path());
    }
    for s in subs {
        remove_empty(&s)?;
    }
    fs::remove_dir(dir)
}

/// Deletes the chosen items. Each one is checked against the safety rules
/// again, and a file that changed since the scan is left alone.
pub fn delete(root: &Path, items: &[&Item], installed: &dyn Fn(&str) -> bool) -> Outcome {
    let mut out = Outcome::default();
    for item in items {
        let path = root.join(&item.rel);
        let result: Result<(), String> = (|| {
            check_target(&item.rel, item.mode, installed)?;
            let meta = path.symlink_metadata().map_err(|_| "it's already gone".to_string())?;
            if meta.file_type().is_symlink() {
                return Err("it's a link".into());
            }
            match item.mode {
                Mode::File => {
                    if !meta.is_file() || meta.len() != item.size || mtime_ms(&meta) != item.mtime_ms {
                        return Err("it changed since the scan".into());
                    }
                    fs::remove_file(&path).map_err(|e| e.to_string())
                }
                Mode::Empty => remove_empty(&path).map_err(|e| e.to_string()),
                Mode::Contents => remove_children(&path).map_err(|e| e.to_string()),
                Mode::Tree => fs::remove_dir_all(&path).map_err(|e| e.to_string()),
            }
        })();
        match result {
            Ok(()) => {
                out.deleted += 1;
                out.freed += item.size;
                out.removed.push(item.rel.clone());
            }
            Err(e) => {
                out.failed += 1;
                if out.first_error.is_none() {
                    out.first_error = Some(format!("{}: {e}", item.name));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::DAY_MS;
    use std::path::PathBuf;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("cleen-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn put(root: &Path, rel: &str, bytes: &[u8]) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, bytes).unwrap();
    }

    fn installed(p: &str) -> bool {
        p == "com.whatsapp"
    }

    #[test]
    fn scans_cleans_and_keeps_one_copy() {
        let root = tmp("scan");
        let photo = vec![7u8; 100_000];
        put(&root, "DCIM/Camera/IMG_1.jpg", &photo);
        put(&root, "Download/IMG_1 (1).jpg", &photo);
        put(&root, "Download/app.apk", b"apk");
        put(&root, "DCIM/.thumbnails/1.jpg", &[1u8; 2000]);
        put(&root, "DCIM/.thumbnails/2.jpg", &[2u8; 3000]);
        put(&root, "Android/media/com.gone.app/a.bin", &[0u8; 500]);
        put(&root, "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Images/IMG-2.jpg", &[3u8; 4000]);
        put(&root, "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/PTT.opus", &[4u8; 2048]);
        fs::create_dir_all(root.join("OldApp/cache/deep")).unwrap();
        fs::create_dir_all(root.join("Pictures/Screenshots")).unwrap();
        put(&root, "Pictures/keep.png", &[9u8; 10]);

        // Junk checks age, so look at it a week later.
        let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64 + 7 * DAY_MS;
        let s = Settings::default();
        let scan = scan(&root, &installed, &s, now, &Progress::default());
        let has = |b: &str, rel: &str| scan.items.iter().any(|i| i.bucket == b && i.rel == rel);

        assert!(has("apks", "Download/app.apk"));
        assert!(has("thumbnails", "DCIM/.thumbnails"));
        assert!(has("residual", "Android/media/com.gone.app"));
        assert!(has("chat.whatsapp.images", "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Images/IMG-2.jpg"));
        assert!(has("chat.whatsapp.voice", "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/PTT.opus"));
        assert!(has("empty", "OldApp"), "the outermost empty folder");
        assert!(!has("empty", "OldApp/cache"));
        assert!(has("empty", "Pictures/Screenshots"));
        assert!(!has("empty", "Pictures"));
        let thumbs = scan.items.iter().find(|i| i.bucket == "thumbnails").unwrap();
        assert_eq!((thumbs.size, thumbs.count), (5000, 2));
        let dupes: Vec<&Item> = scan.items.iter().filter(|i| i.bucket == "dupes").collect();
        assert_eq!(dupes.len(), 2);
        assert_eq!(dupes.iter().filter(|i| i.keep).count(), 1);
        assert_eq!(scan.kinds.get("images").copied(), Some(200_000 + 5000 + 4000 + 10));

        let b = buckets(&scan, &s);
        let d = b.iter().find(|x| x.id == "dupes").unwrap();
        assert_eq!(d.bytes, 100_000);
        assert_eq!(b.iter().find(|x| x.id == "apks").unwrap().ready, 0, "APKs wait for the user by default");

        // Picking every copy still keeps one.
        let mut picks = HashMap::new();
        picks.insert("dupes".to_string(), Pick { all: true, except: vec![] });
        for x in &b {
            if matches!(x.id.as_str(), "thumbnails" | "empty" | "residual") {
                picks.insert(x.id.clone(), x.pick.clone());
            }
        }
        let chosen = resolve(&scan, &picks);
        assert_eq!(chosen.iter().filter(|i| i.bucket == "dupes").count(), 1);
        let out = delete(&root, &chosen, &installed);
        assert_eq!(out.failed, 0, "{:?}", out.first_error);
        assert_eq!(dupes.iter().filter(|i| root.join(&i.rel).exists()).count(), 1);
        assert!(root.join("DCIM/.thumbnails").is_dir());
        assert!(!root.join("DCIM/.thumbnails/1.jpg").exists());
        assert!(!root.join("Android/media/com.gone.app").exists());
        assert!(!root.join("OldApp").exists());
        assert!(root.join("Pictures/keep.png").exists());
        assert!(root.join("Download/app.apk").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn leaves_changed_files_and_unsafe_targets() {
        let root = tmp("safe");
        put(&root, "Download/a.apk", b"one");
        let now = 0;
        let scan = scan(&root, &installed, &Settings::default(), now, &Progress::default());
        let item = scan.items.iter().find(|i| i.bucket == "apks").unwrap().clone();
        put(&root, "Download/a.apk", b"changed!");
        let out = delete(&root, &[&item], &installed);
        assert_eq!((out.deleted, out.failed), (0, 1));
        assert!(root.join("Download/a.apk").exists());

        let evil = Item { rel: "Android/media/com.whatsapp".into(), mode: Mode::Tree, ..item.clone() };
        fs::create_dir_all(root.join("Android/media/com.whatsapp")).unwrap();
        let out = delete(&root, &[&evil], &installed);
        assert_eq!(out.failed, 1);
        assert!(root.join("Android/media/com.whatsapp").exists());

        let up = Item { rel: "../x".into(), mode: Mode::File, ..item };
        assert_eq!(delete(&root, &[&up], &installed).failed, 1);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn picks() {
        let p = Pick { all: true, except: vec![2] };
        assert!(p.has(1) && !p.has(2));
        let p = Pick { all: false, except: vec![2] };
        assert!(!p.has(1) && p.has(2));
    }
}
