//! Cleen's settings, saved as JSON. Anything missing or out of range falls
//! back to its default, so an old or broken file never stops the app.

use serde::{Deserialize, Serialize};

pub const LARGE_SIZES_MB: [u64; 5] = [25, 50, 100, 250, 500];
pub const OLD_DAYS: [u32; 4] = [30, 90, 180, 365];
pub const UNUSED_DAYS: [u32; 4] = [14, 30, 60, 90];

/// Which copy of a set of duplicates is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Keep {
    #[default]
    Oldest,
    Newest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Files from this size (MB) are listed as large files.
    pub large_min_mb: u64,
    /// Downloads not changed for this many days are listed as old.
    pub old_days: u32,
    /// Apps not opened for this many days are listed as unused.
    pub unused_days: u32,
    /// Which duplicate stays.
    pub keep: Keep,
    /// Leftover APKs are ticked for cleaning by default.
    pub select_apks: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { large_min_mb: 50, old_days: 90, unused_days: 30, keep: Keep::Oldest, select_apks: false }
    }
}

fn nearest<T: Copy + Into<u64>>(v: T, ok: &[T], d: T) -> T {
    if ok.iter().any(|x| (*x).into() == v.into()) {
        v
    } else {
        d
    }
}

impl Settings {
    pub fn normalized(&self) -> Settings {
        let d = Settings::default();
        Settings {
            large_min_mb: nearest(self.large_min_mb, &LARGE_SIZES_MB, d.large_min_mb),
            old_days: nearest(self.old_days, &OLD_DAYS, d.old_days),
            unused_days: nearest(self.unused_days, &UNUSED_DAYS, d.unused_days),
            keep: self.keep,
            select_apks: self.select_apks,
        }
    }

    pub fn from_json(text: &str) -> Settings {
        serde_json::from_str::<Settings>(text).map(|s| s.normalized()).unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).unwrap_or_else(|_| "{}".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broken_or_odd_values_fall_back() {
        assert_eq!(Settings::from_json("not json"), Settings::default());
        let s = Settings::from_json(r#"{"largeMinMb": 7, "oldDays": 180, "keep": "newest"}"#);
        assert_eq!(s.large_min_mb, 50);
        assert_eq!(s.old_days, 180);
        assert_eq!(s.keep, Keep::Newest);
        assert_eq!(s.unused_days, 30);
    }

    #[test]
    fn round_trip() {
        let s = Settings { large_min_mb: 250, old_days: 30, unused_days: 90, keep: Keep::Newest, select_apks: true };
        assert_eq!(Settings::from_json(&s.to_json()), s);
    }
}
