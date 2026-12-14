//! What counts as junk, what is chat media, which duplicate stays, and which
//! paths may ever be deleted. Paths here are relative to the shared storage
//! root (`/storage/emulated/0`) and use `/`.

use crate::settings::Keep;
use serde::{Deserialize, Serialize};

pub const DAY_MS: i64 = 86_400_000;

/// Top folders that hold the user's own things. Logs and temp files in them
/// are never listed as junk, and the folders themselves are never removed.
pub const STANDARD_DIRS: [&str; 15] = [
    "Alarms", "Android", "Audiobooks", "DCIM", "Documents", "Download", "Movies", "Music", "Notifications", "Pictures",
    "Podcasts", "Recordings", "Ringtones", "Downloads", "Telegram",
];

const USER_DIRS: [&str; 11] =
    ["DCIM", "Pictures", "Movies", "Music", "Documents", "Recordings", "Audiobooks", "Podcasts", "Ringtones", "Alarms", "Notifications"];

/// How an item is removed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// One file.
    File,
    /// A folder with no file anywhere inside: its empty folders go, bottom up.
    Empty,
    /// Everything inside a folder (a `.thumbnails` folder or an app's cache); the folder stays.
    Contents,
    /// A whole folder left by an app that's no longer installed.
    Tree,
}

/// The kind of junk a path is, if any.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Junk {
    Thumbnails,
    Temp,
    Logs,
    Apks,
}

impl Junk {
    pub fn id(self) -> &'static str {
        match self {
            Junk::Thumbnails => "thumbnails",
            Junk::Temp => "temp",
            Junk::Logs => "logs",
            Junk::Apks => "apks",
        }
    }
}

pub fn components(rel: &str) -> Vec<&str> {
    rel.split('/').filter(|c| !c.is_empty()).collect()
}

fn ext(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, e)) if !stem.is_empty() => e.to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// `com.example.app`: at least two dot-separated parts of letters, digits and `_`.
pub fn looks_like_package(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() >= 2
        && parts.iter().all(|p| {
            !p.is_empty()
                && p.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        })
}

/// `.thumbnails` folder that holds `rel`, if any: "DCIM/.thumbnails".
pub fn thumbnails_dir(rel: &str) -> Option<String> {
    let c = components(rel);
    let i = c.iter().position(|x| x.eq_ignore_ascii_case(".thumbnails"))?;
    if i + 1 >= c.len() {
        return None; // the folder itself, not a file in it
    }
    Some(c[..=i].join("/"))
}

/// An app's cache folder that holds `rel`: "Android/data/<pkg>/cache".
/// Only readable on Android 10; later versions hide Android/data.
pub fn app_cache_dir(rel: &str) -> Option<String> {
    let c = components(rel);
    if c.len() >= 5 && c[0] == "Android" && c[1] == "data" && looks_like_package(c[2]) && c[3] == "cache" {
        return Some(c[..4].join("/"));
    }
    None
}

/// The folder an uninstalled app left: "Android/media/<pkg>" (also data, obb).
pub fn residual_dir(rel: &str, installed: &dyn Fn(&str) -> bool) -> Option<(String, String)> {
    let c = components(rel);
    if c.len() >= 3 && c[0] == "Android" && matches!(c[1], "data" | "obb" | "media") && looks_like_package(c[2]) && !installed(c[2]) {
        return Some((c[..3].join("/"), c[2].to_string()));
    }
    None
}

/// Junk files other than thumbnails, caches and leftovers. `now` and `mtime` in ms.
pub fn junk_file(rel: &str, mtime_ms: i64, now_ms: i64) -> Option<Junk> {
    let c = components(rel);
    let name = *c.last()?;
    if c.first() == Some(&"Android") {
        return None; // apps' own folders: handled as caches and leftovers only
    }
    let e = ext(name);
    if matches!(e.as_str(), "apk" | "apks" | "xapk" | "apkm") {
        return Some(Junk::Apks);
    }
    let in_user_dir = c.len() > 1 && USER_DIRS.iter().any(|d| d.eq_ignore_ascii_case(c[0]));
    // A day old at least, so nothing an app is writing right now.
    let settled = now_ms - mtime_ms >= DAY_MS;
    if !settled || in_user_dir {
        return None;
    }
    if matches!(e.as_str(), "tmp" | "temp" | "crdownload" | "part" | "partial") || name.starts_with("~$") {
        return Some(Junk::Temp);
    }
    if e == "log" {
        return Some(Junk::Logs);
    }
    None
}

/// Large files: apps' private data and game files (Android/data, Android/obb) are left out.
pub fn can_list_large(rel: &str) -> bool {
    let c = components(rel);
    !(c.len() >= 2 && c[0] == "Android" && matches!(c[1], "data" | "obb"))
}

/// Downloads untouched for `days` days.
pub fn is_old_download(rel: &str, mtime_ms: i64, now_ms: i64, days: u32) -> bool {
    let c = components(rel);
    c.len() >= 2 && (c[0].eq_ignore_ascii_case("Download") || c[0].eq_ignore_ascii_case("Downloads")) && now_ms - mtime_ms >= days as i64 * DAY_MS
}

/// Files worth comparing for duplicates: real files of 1 KB and more, outside apps' private folders.
pub fn can_list_duplicate(rel: &str, size: u64) -> bool {
    let c = components(rel);
    let name = c.last().copied().unwrap_or("");
    size >= 1024
        && name != ".nomedia"
        && thumbnails_dir(rel).is_none()
        && !(c.len() >= 2 && c[0] == "Android" && matches!(c[1], "data" | "obb"))
}

// ---------- chat media ----------

pub const CHAT_APPS: [(&str, &str); 3] = [("whatsapp", "WhatsApp"), ("wabusiness", "WhatsApp Business"), ("telegram", "Telegram")];
pub const CHAT_TYPES: [(&str, &str); 7] = [
    ("images", "Photos"),
    ("videos", "Videos"),
    ("voice", "Voice notes"),
    ("audio", "Audio"),
    ("docs", "Documents"),
    ("stickers", "Stickers and GIFs"),
    ("statuses", "Viewed statuses"),
];

fn wa_type(folder: &str) -> Option<&'static str> {
    let f = folder.strip_prefix("WhatsApp Business ").or_else(|| folder.strip_prefix("WhatsApp ")).unwrap_or(folder);
    Some(match f {
        "Images" => "images",
        "Video" | "Video Notes" => "videos",
        "Voice Notes" => "voice",
        "Audio" => "audio",
        "Documents" => "docs",
        "Stickers" | "Animated Gifs" => "stickers",
        ".Statuses" => "statuses",
        _ => return None,
    })
}

fn tg_type(folder: &str) -> Option<&'static str> {
    Some(match folder.strip_prefix("Telegram ").unwrap_or(folder) {
        "Images" => "images",
        "Video" => "videos",
        "Audio" => "audio",
        "Documents" | "Files" => "docs",
        "Stickers" => "stickers",
        _ => return None,
    })
}

/// `(app, type)` of a chat app's media file: ("whatsapp", "images").
pub fn chat_media(rel: &str) -> Option<(&'static str, &'static str)> {
    let mut c = components(rel);
    if c.last() == Some(&".nomedia") || c.len() < 3 {
        return None;
    }
    // Android 11 and later keep the same layout under Android/media/<package>/.
    if c.len() > 3 && c[0] == "Android" && c[1] == "media" {
        let pkg = c[2];
        if matches!(pkg, "com.whatsapp" | "com.whatsapp.w4b" | "org.telegram.messenger" | "org.telegram.messenger.web") {
            c = c[3..].to_vec();
        } else {
            return None;
        }
    }
    if c.len() < 3 {
        return None;
    }
    match c[0] {
        "WhatsApp" if c[1] == "Media" && c.len() >= 4 => wa_type(c[2]).map(|t| ("whatsapp", t)),
        "WhatsApp Business" if c[1] == "Media" && c.len() >= 4 => wa_type(c[2]).map(|t| ("wabusiness", t)),
        "Telegram" => tg_type(c[1]).map(|t| ("telegram", t)),
        "Pictures" | "Movies" | "Music" | "Documents" | "Download" if c[1] == "Telegram" => Some((
            "telegram",
            match c[0] {
                "Pictures" => "images",
                "Movies" => "videos",
                "Music" => "audio",
                _ => "docs",
            },
        )),
        _ => None,
    }
}

// ---------- storage overview ----------

/// The kind of a file by its extension, for the storage overview.
pub fn file_kind(name: &str) -> &'static str {
    match ext(name).as_str() {
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "heic" | "heif" | "bmp" | "dng" | "raw" | "avif" | "tif" | "tiff" => "images",
        "mp4" | "mkv" | "webm" | "3gp" | "mov" | "avi" | "m4v" | "ts" | "wmv" | "flv" => "videos",
        "mp3" | "m4a" | "aac" | "ogg" | "opus" | "wav" | "flac" | "amr" | "mid" | "wma" => "audio",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "odt" | "ods" | "odp" | "rtf" | "csv" | "epub" | "md" => "docs",
        "zip" | "rar" | "7z" | "tar" | "gz" | "xz" | "bz2" | "zst" => "archives",
        "apk" | "apks" | "xapk" | "apkm" => "apks",
        _ => "other",
    }
}

// ---------- duplicates ----------

fn camera_folder(rel: &str) -> bool {
    let c = components(rel);
    matches!(c.first(), Some(&"DCIM") | Some(&"Pictures"))
}

/// Which copy of a set of identical files stays: the oldest (or newest);
/// on a tie, one in DCIM or Pictures, then the shortest path.
pub fn keeper(copies: &[(&str, i64)], keep: Keep) -> usize {
    let mut best = 0;
    for i in 1..copies.len() {
        let (p, t) = copies[i];
        let (bp, bt) = copies[best];
        let better_time = match keep {
            Keep::Oldest => t < bt,
            Keep::Newest => t > bt,
        };
        let tie = t == bt;
        let better_place = camera_folder(p) && !camera_folder(bp);
        let same_place = camera_folder(p) == camera_folder(bp);
        if better_time || (tie && (better_place || (same_place && (p.len(), p) < (bp.len(), bp)))) {
            best = i;
        }
    }
    best
}

// ---------- safety ----------

/// Whether a path may be removed in the given way. Checked again just before
/// every deletion, whatever the scan said.
pub fn check_target(rel: &str, mode: Mode, installed: &dyn Fn(&str) -> bool) -> Result<(), String> {
    let bad = || Err(format!("Cleen doesn't remove {rel}."));
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\0') || rel.contains('\\') {
        return bad();
    }
    let c: Vec<&str> = rel.split('/').collect();
    if c.iter().any(|x| x.is_empty() || *x == "." || *x == "..") {
        return bad();
    }
    let in_android = c[0] == "Android";
    let private = in_android && c.len() >= 2 && matches!(c[1], "data" | "obb");
    match mode {
        Mode::File => {
            // Inside apps' private folders, only cache files and leftovers of removed apps.
            if c.len() == 1 && STANDARD_DIRS.iter().any(|d| d.eq_ignore_ascii_case(c[0])) {
                return bad();
            }
            if private && app_cache_dir(rel).is_none() && residual_dir(rel, installed).is_none() {
                return bad();
            }
            if in_android && c.len() <= 3 {
                return bad();
            }
            Ok(())
        }
        Mode::Empty => {
            if in_android || (c.len() == 1 && STANDARD_DIRS.iter().any(|d| d.eq_ignore_ascii_case(c[0]))) {
                return bad();
            }
            Ok(())
        }
        Mode::Contents => {
            let thumbs = c.last().is_some_and(|x| x.eq_ignore_ascii_case(".thumbnails")) && c.len() >= 2;
            let cache = c.len() == 4 && c[0] == "Android" && c[1] == "data" && looks_like_package(c[2]) && c[3] == "cache";
            if thumbs || cache {
                Ok(())
            } else {
                bad()
            }
        }
        Mode::Tree => {
            if c.len() == 3 && in_android && matches!(c[1], "data" | "obb" | "media") && looks_like_package(c[2]) && !installed(c[2]) {
                Ok(())
            } else {
                bad()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;
    fn none(_: &str) -> bool {
        false
    }
    fn whatsapp_only(p: &str) -> bool {
        p == "com.whatsapp"
    }

    #[test]
    fn packages() {
        assert!(looks_like_package("com.whatsapp"));
        assert!(looks_like_package("org.telegram.messenger"));
        assert!(!looks_like_package("WhatsApp"));
        assert!(!looks_like_package("com..x"));
        assert!(!looks_like_package(".com.x"));
        assert!(!looks_like_package("1com.x"));
    }

    #[test]
    fn thumbnails_and_caches() {
        assert_eq!(thumbnails_dir("DCIM/.thumbnails/123.jpg").as_deref(), Some("DCIM/.thumbnails"));
        assert_eq!(thumbnails_dir("DCIM/.thumbnails"), None);
        assert_eq!(thumbnails_dir("DCIM/Camera/a.jpg"), None);
        assert_eq!(app_cache_dir("Android/data/com.x.y/cache/a/b.bin").as_deref(), Some("Android/data/com.x.y/cache"));
        assert_eq!(app_cache_dir("Android/data/com.x.y/files/a.bin"), None);
    }

    #[test]
    fn residuals_only_for_removed_apps() {
        assert_eq!(residual_dir("Android/media/com.gone.app/x.jpg", &whatsapp_only).map(|x| x.0).as_deref(), Some("Android/media/com.gone.app"));
        assert_eq!(residual_dir("Android/media/com.whatsapp/x.jpg", &whatsapp_only), None);
        assert_eq!(residual_dir("Android/obb/com.game.big/main.obb", &none).map(|x| x.1).as_deref(), Some("com.game.big"));
        assert_eq!(residual_dir("Download/com.gone.app/x", &none), None);
    }

    #[test]
    fn junk_files() {
        let old = NOW - 2 * DAY_MS;
        assert_eq!(junk_file("Download/app.apk", NOW, NOW), Some(Junk::Apks));
        assert_eq!(junk_file("Download/movie.mp4.crdownload", old, NOW), Some(Junk::Temp));
        assert_eq!(junk_file("Download/movie.mp4.crdownload", NOW - 1000, NOW), None, "too fresh");
        assert_eq!(junk_file("SomeApp/logs/today.log", old, NOW), Some(Junk::Logs));
        assert_eq!(junk_file("Documents/notes.log", old, NOW), None, "user folder");
        assert_eq!(junk_file("Android/media/com.x.y/a.tmp", old, NOW), None);
        assert_eq!(junk_file("DCIM/Camera/IMG_1.jpg", old, NOW), None);
        assert_eq!(junk_file(".tmp", old, NOW), None, "no extension, just a dot name");
    }

    #[test]
    fn large_old_and_duplicates() {
        assert!(can_list_large("Movies/a.mp4"));
        assert!(can_list_large("Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Video/v.mp4"));
        assert!(!can_list_large("Android/obb/com.game/main.obb"));
        assert!(is_old_download("Download/a.pdf", NOW - 100 * DAY_MS, NOW, 90));
        assert!(!is_old_download("Download/a.pdf", NOW - 10 * DAY_MS, NOW, 90));
        assert!(!is_old_download("Documents/a.pdf", NOW - 100 * DAY_MS, NOW, 90));
        assert!(can_list_duplicate("DCIM/Camera/a.jpg", 5000));
        assert!(!can_list_duplicate("DCIM/Camera/a.jpg", 100));
        assert!(!can_list_duplicate("DCIM/.thumbnails/a.jpg", 5000));
    }

    #[test]
    fn chat() {
        assert_eq!(chat_media("WhatsApp/Media/WhatsApp Images/IMG-1.jpg"), Some(("whatsapp", "images")));
        assert_eq!(chat_media("WhatsApp/Media/WhatsApp Images/Sent/IMG-1.jpg"), Some(("whatsapp", "images")));
        assert_eq!(
            chat_media("Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/202612/PTT-1.opus"),
            Some(("whatsapp", "voice"))
        );
        assert_eq!(chat_media("Android/media/com.whatsapp/WhatsApp/Media/.Statuses/a.jpg"), Some(("whatsapp", "statuses")));
        assert_eq!(
            chat_media("Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Video/v.mp4"),
            Some(("wabusiness", "videos"))
        );
        assert_eq!(chat_media("Telegram/Telegram Documents/a.pdf"), Some(("telegram", "docs")));
        assert_eq!(chat_media("Pictures/Telegram/a.jpg"), Some(("telegram", "images")));
        assert_eq!(chat_media("Android/media/org.telegram.messenger/Telegram/Telegram Video/v.mp4"), Some(("telegram", "videos")));
        assert_eq!(chat_media("WhatsApp/Media/WhatsApp Images/.nomedia"), None);
        assert_eq!(chat_media("WhatsApp/Databases/msgstore.db.crypt14"), None);
        assert_eq!(chat_media("Android/media/com.other/WhatsApp/Media/WhatsApp Images/a.jpg"), None);
    }

    #[test]
    fn kinds() {
        assert_eq!(file_kind("a.JPG"), "images");
        assert_eq!(file_kind("a.mp4"), "videos");
        assert_eq!(file_kind("a.opus"), "audio");
        assert_eq!(file_kind("a.pdf"), "docs");
        assert_eq!(file_kind("a.apk"), "apks");
        assert_eq!(file_kind(".nomedia"), "other");
    }

    #[test]
    fn keeper_choice() {
        let copies = [("Download/IMG_1.jpg", 200), ("DCIM/Camera/IMG_1.jpg", 100), ("WhatsApp/x.jpg", 300)];
        assert_eq!(keeper(&copies, Keep::Oldest), 1);
        assert_eq!(keeper(&copies, Keep::Newest), 2);
        let tie = [("Download/b/IMG_1.jpg", 100), ("Pictures/IMG_1.jpg", 100), ("Download/IMG_1.jpg", 100)];
        assert_eq!(keeper(&tie, Keep::Oldest), 1, "a camera or pictures folder wins a tie");
    }

    #[test]
    fn safety() {
        let ok = |r: &str, m: Mode| check_target(r, m, &whatsapp_only).is_ok();
        assert!(ok("Download/a.apk", Mode::File));
        assert!(!ok("/Download/a.apk", Mode::File));
        assert!(!ok("Download/../DCIM/a.jpg", Mode::File));
        assert!(!ok("Download", Mode::File));
        assert!(!ok("DCIM", Mode::Empty));
        assert!(ok("OldApp", Mode::Empty));
        assert!(ok("Pictures/Empty/Inner", Mode::Empty));
        assert!(!ok("Android/media/x", Mode::Empty));
        assert!(!ok("Android/data/com.whatsapp/files/a.db", Mode::File));
        assert!(ok("Android/data/com.x.y/cache/a.bin", Mode::File));
        assert!(ok("Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Images/a.jpg", Mode::File));
        assert!(ok("DCIM/.thumbnails", Mode::Contents));
        assert!(ok("Android/data/com.x.y/cache", Mode::Contents));
        assert!(!ok("DCIM/Camera", Mode::Contents));
        assert!(ok("Android/media/com.gone.app", Mode::Tree));
        assert!(!ok("Android/media/com.whatsapp", Mode::Tree), "installed app");
        assert!(!ok("Android/media", Mode::Tree));
        assert!(!ok("Download/com.gone.app", Mode::Tree));
    }
}
