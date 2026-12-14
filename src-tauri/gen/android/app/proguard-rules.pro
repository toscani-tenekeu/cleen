# Cleen: CleenPlugin is loaded by name from Rust, its commands and callbacks
# are found by their annotations, and its argument classes are filled by
# Jackson by property name. Keep all of them as written.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.cleen.android.CleenPlugin { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.ActivityCallback <methods>;
    @app.tauri.annotation.PermissionCallback <methods>;
}
