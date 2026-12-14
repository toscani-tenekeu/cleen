// Calls into the Rust commands (src-tauri/src/commands.rs).

import { invoke } from "@tauri-apps/api/core";

export type Keep = "oldest" | "newest";

export type Settings = {
  /** Files from this size (MB) are large files. */
  largeMinMb: number;
  /** Downloads untouched for this many days are old. */
  oldDays: number;
  /** Apps not opened for this many days are unused. */
  unusedDays: number;
  keep: Keep;
  /** Leftover APKs ticked by default. */
  selectApks: boolean;
};

export type DeviceInfo = { model: string; sdk: number; total: number; free: number; root: string };
export type Permissions = { files: boolean; usage: boolean; sdk: number };

export type Mode = "file" | "empty" | "contents" | "tree";

export type Item = {
  id: number;
  bucket: string;
  rel: string;
  name: string;
  size: number;
  mtimeMs: number;
  mode: Mode;
  count: number;
  group: number;
  keep: boolean;
};

/** Everything but `except` (all), or only `except`. */
export type Pick = { all: boolean; except: number[] };

export type Bucket = { id: string; count: number; bytes: number; all: number; ready: number; pick: Pick; exceptSizes: number[] };

export type Summary = {
  files: number;
  bytes: number;
  kinds: Record<string, number>;
  ms: number;
  at: number;
  buckets: Bucket[];
};

export type ScanStatus = { running: boolean; stage: number; files: number; bytes: number; hasResult: boolean };

export type Outcome = { deleted: number; freed: number; failed: number; removed: string[]; firstError?: string | null };

export type App = {
  pkg: string;
  name: string;
  system: boolean;
  /** -1 when usage access is off. */
  cache: number;
  size: number;
  lastUsed: number;
  installed: number;
};

/** The message of a failed command, for showing to the user. */
export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  setSettings: (settings: Settings) => invoke<Settings>("set_settings", { settings }),
  resetSettings: () => invoke<Settings>("reset_settings"),
  deviceInfo: () => invoke<DeviceInfo>("device_info"),
  permissions: () => invoke<Permissions>("permissions"),
  askFiles: () => invoke<Permissions>("ask_files"),
  askUsage: () => invoke<Permissions>("ask_usage"),
  scanStart: () => invoke<void>("scan_start"),
  scanStatus: () => invoke<ScanStatus>("scan_status"),
  scanCancel: () => invoke<void>("scan_cancel"),
  summary: () => invoke<Summary | null>("scan_summary"),
  items: (bucket: string, offset: number, limit: number) => invoke<{ total: number; items: Item[] }>("scan_items", { bucket, offset, limit }),
  clean: (picks: Record<string, Pick>) => invoke<{ outcome: Outcome; summary: Summary | null }>("clean", { picks }),
  preview: (rel: string) => invoke<{ url: string }>("preview", { rel }).then((r) => r.url),
  openFile: (rel: string) => invoke("open_file", { rel }),
  apps: () => invoke<{ usage: boolean; items: App[] }>("apps"),
  appIcon: (pkg: string) => invoke<{ url: string }>("app_icon", { pkg }).then((r) => r.url),
  openAppInfo: (pkg: string) => invoke("open_app_info", { pkg }),
  uninstall: (pkg: string) => invoke<{ removed: boolean }>("uninstall", { pkg }),
  clearAllCaches: () => invoke<{ done: boolean }>("clear_all_caches"),
  checkUpdate: () => invoke<{ tag: string; available: boolean }>("check_update"),
  openUpdate: () => invoke("open_update"),
  openSource: () => invoke("open_source"),
};
