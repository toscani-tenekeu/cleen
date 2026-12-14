//! Platform independent parts of Cleen for Android: the settings, the rules
//! for what is junk and what may be deleted, the storage scan and the
//! deletion itself. Kept free of Tauri and Android so `cargo test` runs on
//! any computer.

pub mod rules;
pub mod scan;
pub mod settings;

pub use rules::Mode;
pub use scan::{buckets, delete, resolve, scan, Bucket, Item, Outcome, Pick, Progress, Scan};
pub use settings::{Keep, Settings};
