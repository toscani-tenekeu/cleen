//! Cleen for Android. The UI (SolidJS) talks to these Rust commands. Rust
//! owns the settings, the storage scan, the safety rules and the deletion
//! (with all-files access it reads shared storage directly), and asks the
//! Kotlin side (`CleenPlugin` in gen/android) only for what needs Android:
//! permissions, storage totals, the app list with caches and last use, the
//! system's clear-cache and uninstall screens, previews and updates.

mod commands;
mod phone;
mod store;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "android")]
    android_logger::init_once(android_logger::Config::default().with_max_level(log::LevelFilter::Info).with_tag("Cleen"));

    tauri::Builder::default()
        .plugin(phone::init())
        .setup(|app| {
            use tauri::Manager;
            let settings = store::load(app.handle());
            app.manage(store::SettingsState::new(settings));
            app.manage(commands::ScanState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::set_settings,
            commands::reset_settings,
            commands::device_info,
            commands::permissions,
            commands::ask_files,
            commands::ask_usage,
            commands::scan_start,
            commands::scan_status,
            commands::scan_cancel,
            commands::scan_summary,
            commands::scan_items,
            commands::clean,
            commands::preview,
            commands::open_file,
            commands::apps,
            commands::app_icon,
            commands::open_app_info,
            commands::uninstall,
            commands::clear_all_caches,
            commands::check_update,
            commands::open_update,
            commands::open_source,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cleen");
}
