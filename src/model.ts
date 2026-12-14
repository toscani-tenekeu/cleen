// Labels, groups, picks and text formatting. Pure functions (no Tauri, no DOM)
// so they can be unit-tested with `npm test`.

import type { App, Bucket, Keep, Pick, Settings } from "./api";

export const DEFAULT_SETTINGS: Settings = { largeMinMb: 50, oldDays: 90, unusedDays: 30, keep: "oldest", selectApks: false };
export const LARGE_SIZES = [25, 50, 100, 250, 500] as const;
export const OLD_DAYS = [30, 90, 180, 365] as const;
export const UNUSED_DAYS = [14, 30, 60, 90] as const;
export const KEEPS: readonly { id: Keep; label: string }[] = [
  { id: "oldest", label: "Oldest" },
  { id: "newest", label: "Newest" },
];

/** Settings from anything (an old or broken value falls back to its default). */
export function normalizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const r = raw ?? {};
  const pick = <T,>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return {
    largeMinMb: pick(r.largeMinMb, LARGE_SIZES, DEFAULT_SETTINGS.largeMinMb as (typeof LARGE_SIZES)[number]),
    oldDays: pick(r.oldDays, OLD_DAYS, DEFAULT_SETTINGS.oldDays as (typeof OLD_DAYS)[number]),
    unusedDays: pick(r.unusedDays, UNUSED_DAYS, DEFAULT_SETTINGS.unusedDays as (typeof UNUSED_DAYS)[number]),
    keep: pick(r.keep, KEEPS.map((k) => k.id), DEFAULT_SETTINGS.keep),
    selectApks: typeof r.selectApks === "boolean" ? r.selectApks : DEFAULT_SETTINGS.selectApks,
  };
}

// ---------- buckets and groups ----------

export type Group = "junk" | "large" | "old" | "dupes" | "chat";

export const JUNK = ["thumbnails", "temp", "logs", "apks", "empty", "appcache", "residual"] as const;

const BUCKET_TEXT: Record<string, { label: string; note: string }> = {
  thumbnails: { label: "Thumbnail caches", note: "Small copies of photos the gallery rebuilds by itself." },
  temp: { label: "Temporary files", note: "Unfinished downloads and temp files over a day old." },
  logs: { label: "Log files", note: "Logs apps left in shared storage." },
  apks: { label: "Installer files", note: "APKs you've downloaded. The installed apps stay." },
  empty: { label: "Empty folders", note: "Folders with nothing inside." },
  appcache: { label: "App caches", note: "Caches apps keep in shared storage (Android 10)." },
  residual: { label: "Leftovers of removed apps", note: "Folders of apps that are no longer installed." },
  large: { label: "Large files", note: "Your biggest files. Check them before deleting." },
  old: { label: "Old downloads", note: "Downloads you haven't touched in a while." },
  dupes: { label: "Duplicates", note: "Identical files. One copy of each always stays." },
};

export const CHAT_APPS: Record<string, string> = { whatsapp: "WhatsApp", wabusiness: "WhatsApp Business", telegram: "Telegram" };
export const CHAT_TYPES: Record<string, string> = {
  images: "Photos",
  videos: "Videos",
  voice: "Voice notes",
  audio: "Audio",
  docs: "Documents",
  stickers: "Stickers and GIFs",
  statuses: "Viewed statuses",
};
const CHAT_ORDER = Object.keys(CHAT_TYPES);

export const GROUPS: readonly { id: Group; label: string; note: string }[] = [
  { id: "junk", label: "Junk files", note: "Caches, temp files, logs, empty folders and leftovers." },
  { id: "large", label: "Large files", note: "Files bigger than your size limit." },
  { id: "old", label: "Old downloads", note: "Downloads untouched for months." },
  { id: "dupes", label: "Duplicates", note: "Identical files and photos." },
  { id: "chat", label: "Chat media", note: "WhatsApp and Telegram photos, videos and more." },
];

export function groupOf(bucket: string): Group {
  if (bucket.startsWith("chat.")) return "chat";
  if ((JUNK as readonly string[]).includes(bucket)) return "junk";
  return bucket as Group;
}

export function bucketLabel(id: string): string {
  if (id.startsWith("chat.")) {
    const [, app, type] = id.split(".");
    return `${CHAT_APPS[app] ?? app} · ${CHAT_TYPES[type] ?? type}`;
  }
  return BUCKET_TEXT[id]?.label ?? id;
}

export function bucketNote(id: string): string {
  if (id.startsWith("chat.")) return id.endsWith(".statuses") ? "Statuses you've seen, kept by WhatsApp." : "Sent and received files.";
  return BUCKET_TEXT[id]?.note ?? "";
}

/** A group's buckets in a steady order: junk as listed, chat by app then type. */
export function bucketsOf(group: Group, all: readonly Bucket[]): Bucket[] {
  const mine = all.filter((b) => groupOf(b.id) === group);
  const rank = (id: string) => {
    if (id.startsWith("chat.")) {
      const [, app, type] = id.split(".");
      return Object.keys(CHAT_APPS).indexOf(app) * 100 + CHAT_ORDER.indexOf(type);
    }
    const j = (JUNK as readonly string[]).indexOf(id);
    return j < 0 ? 0 : j;
  };
  return mine.sort((a, b) => rank(a.id) - rank(b.id));
}

// ---------- picks ----------

export const hasPick = (p: Pick, id: number) => p.all !== p.except.includes(id);

export function togglePick(p: Pick, id: number): Pick {
  return { all: p.all, except: p.except.includes(id) ? p.except.filter((x) => x !== id) : [...p.except, id] };
}

/** Bytes and number of items a pick covers. `sizes` knows every id in `except`. */
export function pickTotals(b: Bucket, p: Pick, sizes: ReadonlyMap<number, number>): { bytes: number; count: number } {
  const ex = p.except.reduce((s, id) => s + (sizes.get(id) ?? 0), 0);
  return p.all ? { bytes: Math.max(0, b.all - ex), count: Math.max(0, b.count - p.except.length) } : { bytes: ex, count: p.except.length };
}

/** "all", "none" or "some": for a bucket's tick. */
export function pickState(b: Bucket, p: Pick): "all" | "none" | "some" {
  const n = p.all ? b.count - p.except.length : p.except.length;
  return n <= 0 ? "none" : n >= b.count ? "all" : "some";
}

// ---------- text ----------

/** 950 KB, 12.4 MB, 1.2 GB. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const kb = bytes / 1024;
  if (kb < 1000) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = kb / 1024;
  if (mb < 1000) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 100 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

/** The size as a number and a unit, for the big counter: ["1.2", "GB"]. */
export function sizeParts(bytes: number): [string, string] {
  const [n, u] = formatSize(bytes).split(" ");
  return [n, u];
}

/** 1,234 in the phone's language. */
export function formatCount(n: number, locale?: string): string {
  return n.toLocaleString(locale);
}

/** "12 Dec 2025" or "12 Dec" this year. */
export function formatDate(ms: number, now: number = Date.now(), locale?: string): string {
  if (!ms) return "";
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(locale, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

/** "today", "yesterday", "5 days ago", "3 weeks ago", "4 months ago", "over a year ago". */
export function formatAgo(ms: number, now: number = Date.now()): string {
  const days = Math.floor((now - ms) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return "over a year ago";
}

/** The folder a file is in, shortened: "WhatsApp/…/Sent". */
export function folderOf(rel: string): string {
  const parts = rel.split("/").slice(0, -1);
  if (parts.length === 0) return "Main storage";
  if (parts[0] === "Android" && parts[1] === "media" && parts.length > 3) parts.splice(0, 3);
  return parts.length > 3 ? `${parts[0]}/…/${parts[parts.length - 1]}` : parts.join("/");
}

const IMAGE = /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i;
const VIDEO = /\.(mp4|mkv|webm|3gp|mov|avi|m4v)$/i;
export const isPicture = (name: string) => IMAGE.test(name) || VIDEO.test(name);
export const isVideo = (name: string) => VIDEO.test(name);

// ---------- apps ----------

/** Apps you can uninstall that haven't been opened for `days` days (or, with no
 *  record of use, were installed more than `days` days ago), longest unused first. */
export function unusedApps(apps: readonly App[], days: number, now: number = Date.now()): App[] {
  const limit = now - days * 86_400_000;
  return apps
    .filter((a) => !a.system && (a.lastUsed > 0 ? a.lastUsed < limit : a.installed > 0 && a.installed < limit))
    .sort((a, b) => (a.lastUsed || a.installed) - (b.lastUsed || b.installed));
}

/** Apps with a cache, biggest first. */
export function cachedApps(apps: readonly App[]): App[] {
  return apps.filter((a) => a.cache > 0).sort((a, b) => b.cache - a.cache);
}

// ---------- versions ----------

/** "Android 15" for API level 35. */
export function androidName(sdk: number): string {
  const names: Record<number, string> = { 29: "10", 30: "11", 31: "12", 32: "12L", 33: "13", 34: "14", 35: "15", 36: "16", 37: "17" };
  return names[sdk] ? `Android ${names[sdk]}` : `Android (API ${sdk})`;
}

/** True when `latest` (like "v0.1.1") is a newer version than `current` (like "0.1.0"). */
export function isNewer(latest: string, current: string): boolean {
  const parts = (v: string) => v.trim().replace(/^v/i, "").split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  if (!latest.trim() || !current.trim()) return false;
  const a = parts(latest);
  const b = parts(current);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}
