// Renders the built UI (dist/) in Chrome with a stand-in for the Android side,
// and saves screenshots of each screen at common phone widths into screens/.
// Usage: node scripts/screens.mjs [path-to-chrome]   (needs playwright-core)
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright-core";

const root = new URL("../dist/", import.meta.url).pathname;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;

/** The Android side, faked: a phone, a finished scan and a few apps. */
const fake = (scanned) => `
  const GB = 1024 * 1024 * 1024, MB = 1024 * 1024, DAY = 86400000, now = Date.now();
  const settings = { largeMinMb: 50, oldDays: 90, unusedDays: 30, keep: "oldest", selectApks: false };
  const pic = (c) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="' + c + '"/></svg>');
  const b = (id, count, bytes, all, pick) => ({ id, count, bytes, all: all ?? bytes, ready: count, pick: pick ?? { all: false, except: [] }, exceptSizes: [] });
  const buckets = [
    b("thumbnails", 3, 412 * MB, null, { all: true, except: [] }),
    b("appcache", 14, 1.3 * GB, null, { all: true, except: [] }),
    b("residual", 4, 260 * MB, null, { all: true, except: [] }),
    b("temp", 21, 38 * MB, null, { all: true, except: [] }),
    b("logs", 9, 6 * MB, null, { all: true, except: [] }),
    b("empty", 57, 0, null, { all: true, except: [] }),
    b("apks", 3, 182 * MB),
    b("large", 12, 6.4 * GB),
    b("old", 41, 2.2 * GB),
    { ...b("dupes", 36, 940 * MB, 1.9 * GB, { all: true, except: [101, 104] }), exceptSizes: [4.2 * MB, 2.1 * MB] },
    b("chat.whatsapp.images", 812, 1.1 * GB),
    b("chat.whatsapp.videos", 96, 2.4 * GB),
    b("chat.whatsapp.voice", 230, 84 * MB),
    b("chat.telegram.videos", 18, 640 * MB),
  ];
  const summary = { files: 48213, bytes: 71 * GB, kinds: { images: 14 * GB, videos: 29 * GB, audio: 2 * GB, docs: 1.5 * GB, archives: 0.6 * GB, apks: 0.4 * GB, other: 3 * GB }, ms: 8200, at: now, buckets };
  const large = [
    { id: 1, bucket: "large", rel: "DCIM/Camera/VID_20260812_181002.mp4", name: "VID_20260812_181002.mp4", size: 1.9 * GB, mtimeMs: now - 120 * DAY, mode: "file", count: 1, group: 0, keep: false },
    { id: 2, bucket: "large", rel: "Movies/Holiday 2025.mkv", name: "Holiday 2025.mkv", size: 1.4 * GB, mtimeMs: now - 300 * DAY, mode: "file", count: 1, group: 0, keep: false },
    { id: 3, bucket: "large", rel: "Download/ubuntu-26.04-desktop.iso", name: "ubuntu-26.04-desktop.iso", size: 980 * MB, mtimeMs: now - 60 * DAY, mode: "file", count: 1, group: 0, keep: false },
    { id: 4, bucket: "large", rel: "DCIM/Camera/PXL_20260930_090112.jpg", name: "PXL_20260930_090112.jpg", size: 64 * MB, mtimeMs: now - 75 * DAY, mode: "file", count: 1, group: 0, keep: false },
  ];
  const apps = [
    { pkg: "com.instagram.android", name: "Instagram", system: false, cache: 820 * MB, size: 410 * MB, lastUsed: now - DAY, installed: now - 400 * DAY },
    { pkg: "com.spotify.music", name: "Spotify", system: false, cache: 560 * MB, size: 190 * MB, lastUsed: now - 2 * DAY, installed: now - 500 * DAY },
    { pkg: "com.android.chrome", name: "Chrome", system: true, cache: 310 * MB, size: 280 * MB, lastUsed: now - 3600000, installed: now - 900 * DAY },
    { pkg: "com.example.scanner", name: "Doc Scanner", system: false, cache: 12 * MB, size: 95 * MB, lastUsed: now - 140 * DAY, installed: now - 600 * DAY },
    { pkg: "com.example.game", name: "Puzzle Quest", system: false, cache: 48 * MB, size: 1.2 * GB, lastUsed: 0, installed: now - 75 * DAY },
  ];
  const answers = {
    get_settings: () => settings,
    set_settings: (a) => a.settings,
    reset_settings: () => settings,
    device_info: () => ({ model: "Xiaomi 25078RA3EA", sdk: 35, total: 256 * GB, free: 41.6 * GB, root: "/storage/emulated/0" }),
    permissions: () => ({ files: true, usage: true, sdk: 35 }),
    scan_status: () => ({ running: false, stage: ${scanned ? 3 : 0}, files: 0, bytes: 0, hasResult: ${scanned} }),
    scan_summary: () => (${scanned} ? summary : null),
    scan_items: (a) => ({ total: a.bucket === "large" ? large.length : 0, items: a.bucket === "large" ? large : [] }),
    preview: (a) => ({ url: pic(a.rel.includes("Camera") ? "#4a6b55" : "#3b4a63") }),
    apps: () => ({ usage: true, items: apps }),
    app_icon: (a) => ({ url: pic(["#e1306c", "#1db954", "#4285f4", "#f2b14b", "#8f8cf2"][apps.findIndex((x) => x.pkg === a.pkg) % 5]) }),
    check_update: () => ({ tag: "v0.1.0", available: false }),
    "plugin:app|version": () => "0.1.0",
  };
  window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args ?? {}) : null),
    transformCallback: () => 0,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  };
`;

const shots = [
  // [label, scanned, steps]
  ["start", false, []],
  ["clean", true, []],
  ["review", true, [["button", /^Large files/]]],
  ["junk", true, [["button", /^Junk files/]]],
  ["apps", true, [["button", "Apps"]]],
  ["unused", true, [["button", "Apps"], ["button", "Unused"]]],
  ["settings", true, [["button", "Settings"]]],
];

const browser = await chromium.launch({ executablePath: process.argv[2] || undefined });
await mkdir("screens", { recursive: true });
for (const width of [360, 412]) {
  for (const [label, scanned, steps] of shots) {
    const tall = label === "settings" || label === "clean";
    const page = await browser.newPage({ viewport: { width, height: tall ? 1300 : 800 }, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => console.log(`PAGE ERROR ${label}: ${e.message}`));
    await page.addInitScript(fake(scanned));
    await page.goto(url);
    await page.waitForTimeout(400);
    for (const [role, name] of steps) {
      await page.getByRole(role, { name, exact: typeof name === "string" }).first().click();
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: `screens/${label}-${width}.png` });
    // A small copy in the log too, for when the artifact store can't be reached.
    if (process.env.SCREENS_LOG) {
      const jpg = await page.screenshot({ type: "jpeg", quality: 60 });
      console.log(`SCREEN ${label}-${width} ${jpg.toString("base64")}`);
    }
    await page.close();
  }
}
await browser.close();
server.close();
console.log("screens/ written");
