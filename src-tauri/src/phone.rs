//! Bridge to the Kotlin `CleenPlugin`. On Android every call goes to Kotlin;
//! elsewhere (a desktop `cargo check`) calls fail with a clear error.

use serde::{de::DeserializeOwned, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub struct Phone<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    _r: std::marker::PhantomData<fn() -> R>,
}

impl<R: Runtime> Phone<R> {
    /// Runs a Kotlin command and returns its answer, or the reason it failed.
    #[cfg(target_os = "android")]
    pub async fn call<T: DeserializeOwned>(&self, command: &str, payload: impl Serialize) -> Result<T, String> {
        self.handle.run_mobile_plugin_async(command, payload).await.map_err(|e| {
            let msg = e.to_string();
            log::warn!("phone.{command}: {msg}");
            msg
        })
    }

    #[cfg(not(target_os = "android"))]
    pub async fn call<T: DeserializeOwned>(&self, command: &str, _payload: impl Serialize) -> Result<T, String> {
        Err(format!("Cleen cleans Android phones only ({command})."))
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("cleen")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            let phone = Phone { handle: _api.register_android_plugin("com.cleen.android", "CleenPlugin")? };
            #[cfg(not(target_os = "android"))]
            let phone: Phone<R> = Phone { _r: std::marker::PhantomData };
            app.manage(phone);
            Ok(())
        })
        .build()
}
