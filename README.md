# Cleen

A deep, simple phone cleaner for Android, in the same quiet style as
[Rekko for Android](https://github.com/toscani-tenekeu/rekko-for-android).

Built with Rust and [Tauri 2](https://tauri.app), a SolidJS interface, and a
small Kotlin layer for Android's permissions, app storage and usage data. The
scan itself runs in Rust, on the phone, and nothing leaves the phone.

## Features

- **Junk files:** thumbnail caches, app caches in shared storage, folders left by uninstalled apps, temp files, logs, leftover APKs and empty folders.
- **Large files** and **old downloads**, with limits you choose.
- **Duplicates:** identical files and photos, compared by content; one copy always stays.
- **Chat media:** WhatsApp, WhatsApp Business and Telegram photos, videos, voice notes, documents, stickers and statuses.
- **App caches:** per app and in total, cleared through Android's own screens.
- **Unused apps:** sorted by when you last opened them, with uninstall.
- **Review first:** you see every file before it goes, and nothing is deleted without your confirmation.

## Permissions

| Permission | Why |
| --- | --- |
| All files access | To look through shared storage and remove what you pick. |
| Usage access | To show each app's size, its cache and when you last used it. |
| Query all packages | To tell leftover folders from folders of installed apps. |
| Request delete packages | To open Android's uninstall prompt. |

Android 10 and later keep each app's private data out of reach without root,
so private caches are cleared through Android's own screens.

## Install

Download `Cleen_<version>_android.apk` from the
[latest release](https://github.com/toscani-tenekeu/cleen/releases/latest)
and open it on the phone. Android asks to allow installs from your browser or
file manager the first time.

## Build

You need Node 22, Rust (stable) with the Android targets, Java 21, and the
Android SDK and NDK, with `ANDROID_HOME` and `NDK_HOME` set.

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
npm ci
npm test                                   # UI logic tests
(cd src-tauri && cargo test -p cleen-core) # scan and safety rule tests
npx tauri android dev                      # run on a connected phone or emulator
npx tauri android build --apk --aab        # release build
```

The Android project lives in `src-tauri/gen/android`. The Kotlin plugin is in
`app/src/main/java/com/cleen/android`.

## Releases and signing

GitHub Actions builds the APK and the App Bundle on every push. When the
version in `package.json` has no `v<version>` tag yet, a push to `master`
publishes a release with notes from `CHANGELOG.md`.

Release builds are signed with the key stored in these repository secrets
(Settings > Secrets and variables > Actions):

| Secret | What it holds |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The keystore file (`.jks`), base64-encoded |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore password |
| `ANDROID_KEY_ALIAS` | The key's alias in the keystore |
| `ANDROID_KEY_PASSWORD` | The key's password (the keystore password if left out) |

Without them, the build is signed with a temporary key made for that run, and
its files and release notes say it is a test build. A phone can't update a
test build with a properly signed one: uninstall it first.

## License

[GNU Affero General Public License v3.0](LICENSE).
