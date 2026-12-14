import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, Bucket } from "./api.ts";
import {
  bucketLabel,
  bucketsOf,
  folderOf,
  formatAgo,
  formatSize,
  groupOf,
  hasPick,
  isNewer,
  normalizeSettings,
  pickState,
  pickTotals,
  togglePick,
  unusedApps,
  cachedApps,
  DEFAULT_SETTINGS,
} from "./model.ts";

const DAY = 86_400_000;
const bucket = (id: string, count: number, all: number): Bucket => ({ id, count, bytes: all, all, ready: 0, pick: { all: false, except: [] }, exceptSizes: [] });

test("settings fall back to defaults", () => {
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings({ largeMinMb: 7, oldDays: 180, keep: "newest" }), { ...DEFAULT_SETTINGS, oldDays: 180, keep: "newest" });
});

test("groups and labels", () => {
  assert.equal(groupOf("thumbnails"), "junk");
  assert.equal(groupOf("residual"), "junk");
  assert.equal(groupOf("chat.whatsapp.voice"), "chat");
  assert.equal(groupOf("dupes"), "dupes");
  assert.equal(bucketLabel("chat.whatsapp.voice"), "WhatsApp · Voice notes");
  assert.equal(bucketLabel("apks"), "Installer files");
  const order = bucketsOf("chat", [bucket("chat.telegram.images", 1, 1), bucket("chat.whatsapp.videos", 1, 1), bucket("chat.whatsapp.images", 1, 1), bucket("large", 1, 1)]);
  assert.deepEqual(order.map((b) => b.id), ["chat.whatsapp.images", "chat.whatsapp.videos", "chat.telegram.images"]);
});

test("picks", () => {
  const b = bucket("large", 4, 1000);
  const sizes = new Map([[1, 100], [2, 300]]);
  const all = { all: true, except: [] as number[] };
  assert.deepEqual(pickTotals(b, all, sizes), { bytes: 1000, count: 4 });
  const less = togglePick(all, 2);
  assert.equal(hasPick(less, 2), false);
  assert.equal(hasPick(less, 1), true);
  assert.deepEqual(pickTotals(b, less, sizes), { bytes: 700, count: 3 });
  assert.equal(pickState(b, less), "some");
  const some = togglePick({ all: false, except: [] }, 1);
  assert.deepEqual(pickTotals(b, some, sizes), { bytes: 100, count: 1 });
  assert.equal(pickState(b, { all: false, except: [] }), "none");
  assert.equal(pickState(b, all), "all");
});

test("text", () => {
  assert.equal(formatSize(0), "0 KB");
  assert.equal(formatSize(1536), "2 KB");
  assert.equal(formatSize(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatSize(3.4 * 1024 ** 3), "3.4 GB");
  const now = Date.UTC(2026, 11, 14);
  assert.equal(formatAgo(now - 3 * DAY, now), "3 days ago");
  assert.equal(formatAgo(now - 20 * DAY, now), "2 weeks ago");
  assert.equal(formatAgo(now - 100 * DAY, now), "3 months ago");
  assert.equal(formatAgo(now - 500 * DAY, now), "over a year ago");
  assert.equal(folderOf("a.jpg"), "Main storage");
  assert.equal(folderOf("Download/x.pdf"), "Download");
  assert.equal(folderOf("Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Images/Sent/a.jpg"), "WhatsApp/…/Sent");
});

test("apps", () => {
  const now = Date.UTC(2026, 11, 14);
  const app = (pkg: string, lastUsed: number, installed: number, system = false, cache = 0): App => ({ pkg, name: pkg, system, cache, size: 1, lastUsed, installed });
  const list = [app("a", now - 2 * DAY, now - 400 * DAY), app("b", now - 90 * DAY, now - 400 * DAY, false, 50), app("c", 0, now - 100 * DAY), app("d", 0, now - 3 * DAY), app("s", now - 300 * DAY, 1, true, 900)];
  assert.deepEqual(unusedApps(list, 30, now).map((a) => a.pkg), ["c", "b"]);
  assert.deepEqual(cachedApps(list).map((a) => a.pkg), ["s", "b"]);
});

test("versions", () => {
  assert.ok(isNewer("v0.1.1", "0.1.0"));
  assert.ok(!isNewer("v0.1.0", "0.1.0"));
  assert.ok(!isNewer("", "0.1.0"));
});
