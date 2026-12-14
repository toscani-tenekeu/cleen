import { For, Show, createEffect, createMemo, createResource, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import { getVersion } from "@tauri-apps/api/app";
import { api, errorText, type App as AppInfo, type Bucket, type DeviceInfo, type Item, type Permissions, type Pick, type ScanStatus, type Settings, type Summary } from "./api";
import {
  DEFAULT_SETTINGS,
  GROUPS,
  KEEPS,
  LARGE_SIZES,
  OLD_DAYS,
  UNUSED_DAYS,
  androidName,
  bucketLabel,
  bucketNote,
  bucketsOf,
  cachedApps,
  folderOf,
  formatAgo,
  formatCount,
  formatDate,
  formatSize,
  hasPick,
  isNewer,
  isPicture,
  isVideo,
  normalizeSettings,
  pickState,
  pickTotals,
  sizeParts,
  togglePick,
  unusedApps,
  type Group,
} from "./model";

type Tab = "clean" | "apps" | "settings";
type View = { group: Group; bucket?: string };
const PAGE = 100;

/* ---------- icons (1.6px strokes, 20px box, as in Rekko) ---------- */

const Icon = (props: { children: JSX.Element; size?: number }) => (
  <svg viewBox="0 0 20 20" width={props.size ?? 22} height={props.size ?? 22} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {props.children}
  </svg>
);
const IconSpark = (p: { size?: number }) => (
  <Icon size={p.size}>
    <path d="M10 2.5c.6 4.4 1.9 5.7 6.3 6.3v.4c-4.4.6-5.7 1.9-6.3 6.3h-.4c-.6-4.4-1.9-5.7-6.3-6.3v-.4c4.4-.6 5.7-1.9 6.3-6.3z" fill="currentColor" stroke-width="1" />
  </Icon>
);
const IconApps = () => (
  <Icon>
    <rect x="3" y="3" width="5.5" height="5.5" rx="1.5" />
    <rect x="11.5" y="3" width="5.5" height="5.5" rx="1.5" />
    <rect x="3" y="11.5" width="5.5" height="5.5" rx="1.5" />
    <rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.5" />
  </Icon>
);
const IconGear = () => (
  <Icon>
    <path d="M3 6h8M15 6h2M3 14h2M9 14h8" />
    <circle cx="13" cy="6" r="2" />
    <circle cx="7" cy="14" r="2" />
  </Icon>
);
const IconBack = () => (
  <Icon>
    <path d="M12 4.5L6.5 10l5.5 5.5" />
  </Icon>
);
const IconChevron = () => (
  <Icon size={18}>
    <path d="M8 5l5 5-5 5" />
  </Icon>
);
const IconTrash = () => (
  <Icon>
    <path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10" />
  </Icon>
);
const IconCheck = () => (
  <Icon size={16}>
    <path d="M4.5 10.5l3.5 3.5 7.5-8" stroke-width="2" />
  </Icon>
);
const IconDash = () => (
  <Icon size={16}>
    <path d="M5 10h10" stroke-width="2" />
  </Icon>
);
const IconFolder = () => (
  <Icon>
    <path d="M2.5 5.5a1 1 0 0 1 1-1h4l1.5 2h7.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z" />
  </Icon>
);
const IconFile = () => (
  <Icon>
    <path d="M5 2.5h6.5l3.5 3.5v11.5H5z" />
    <path d="M11.5 2.5V6H15" />
  </Icon>
);
const IconCopy = () => (
  <Icon>
    <rect x="6.5" y="6.5" width="10" height="10" rx="1.5" />
    <path d="M3.5 13V4.5a1 1 0 0 1 1-1H13" />
  </Icon>
);
const IconBig = () => (
  <Icon>
    <path d="M10 3v10M6 9l4 4 4-4" />
    <path d="M4 16.5h12" />
  </Icon>
);
const IconClock = () => (
  <Icon>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 6v4l2.5 2" />
  </Icon>
);
const IconChat = () => (
  <Icon>
    <path d="M4 4.5h12a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z" />
  </Icon>
);
const IconBroom = () => (
  <Icon>
    <path d="M14.5 2.5l-4 6" />
    <path d="M7 8.5l6 3.5-1.5 5.5c-2.5 0-5.5-1.5-8-4z" />
  </Icon>
);
const IconLock = () => (
  <Icon>
    <rect x="4" y="9" width="12" height="8.5" rx="1.5" />
    <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
  </Icon>
);
const IconOpen = () => (
  <Icon>
    <path d="M11 3.5h5.5V9M16.5 3.5L9.5 10.5" />
    <path d="M14 12v4.5H3.5V6H8" />
  </Icon>
);
const IconPlay = () => (
  <Icon size={16}>
    <path d="M7 4.5v11l8.5-5.5z" fill="currentColor" stroke-linejoin="round" />
  </Icon>
);
const IconDownload = () => (
  <Icon>
    <path d="M10 3v9.5M6.5 9L10 12.5 13.5 9M4 16.5h12" />
  </Icon>
);
const IconReset = () => (
  <Icon>
    <path d="M4 10a6 6 0 1 0 2-4.5M4 3.5v3h3" />
  </Icon>
);
const IconRefresh = () => (
  <Icon>
    <path d="M16 10a6 6 0 1 1-2-4.5M16 3.5v3h-3" />
  </Icon>
);
const IconGitHub = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

const GROUP_ICON: Record<Group, () => JSX.Element> = {
  junk: IconBroom,
  large: IconBig,
  old: IconClock,
  dupes: IconCopy,
  chat: IconChat,
};

const KIND_LABEL: Record<string, string> = {
  images: "Photos",
  videos: "Videos",
  audio: "Audio",
  docs: "Documents",
  archives: "Archives",
  apks: "Installers",
  other: "Other files",
};
const KIND_ORDER = ["images", "videos", "audio", "docs", "archives", "apks", "other"];

/* ---------- small pieces ---------- */

function Switch(props: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" class="switch" aria-checked={props.on} aria-label={props.label} disabled={props.disabled} onClick={() => props.onChange(!props.on)} />;
}

function Segments<T extends string | number>(props: { value: T; options: readonly { id: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="segments" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {(o) => (
          <button type="button" role="radio" aria-checked={props.value === o.id} classList={{ on: props.value === o.id }} disabled={o.disabled} onClick={() => props.onChange(o.id)}>
            {o.label}
          </button>
        )}
      </For>
    </div>
  );
}

function Tick(props: { state: "all" | "none" | "some" }) {
  return (
    <span class="check" classList={{ on: props.state !== "none" }}>
      <Show when={props.state === "all"}>
        <IconCheck />
      </Show>
      <Show when={props.state === "some"}>
        <IconDash />
      </Show>
    </span>
  );
}

function Thumb(props: { item: Item }) {
  const pic = () => props.item.mode === "file" && isPicture(props.item.name);
  const [url] = createResource(() => (pic() ? props.item.rel : null), (rel) => api.preview(rel).catch(() => ""));
  return (
    <span class="thumb">
      <Show when={pic() && url()} fallback={<span class="thumb-ic">{props.item.mode === "file" ? <IconFile /> : <IconFolder />}</span>}>
        <img src={url()} alt="" draggable={false} />
        <Show when={isVideo(props.item.name)}>
          <span class="thumb-play">
            <IconPlay />
          </span>
        </Show>
      </Show>
    </span>
  );
}

function AppIcon(props: { pkg: string }) {
  const [url] = createResource(() => props.pkg, (pkg) => api.appIcon(pkg).catch(() => ""));
  return (
    <span class="thumb app">
      <Show when={url()} fallback={<span class="thumb-ic"><IconApps /></span>}>
        <img src={url()} alt="" draggable={false} />
      </Show>
    </span>
  );
}

/* ---------- app ---------- */

export default function App() {
  const [tab, setTab] = createSignal<Tab>("clean");
  const [settings, setSettings] = createSignal<Settings>(DEFAULT_SETTINGS);
  const [device, setDevice] = createSignal<DeviceInfo | null>(null);
  const [perms, setPerms] = createSignal<Permissions | null>(null);
  const [version, setVersion] = createSignal("");
  const [status, setStatus] = createSignal<ScanStatus | null>(null);
  const [summary, setSummary] = createSignal<Summary | null>(null);
  const [picks, setPicks] = createSignal<Record<string, Pick>>({});
  const [sizesVer, setSizesVer] = createSignal(0);
  const sizes = new Map<number, number>();
  const [view, setView] = createSignal<View | null>(null);
  const [confirm, setConfirm] = createSignal<{ title: string; note: string; picks: Record<string, Pick> } | null>(null);
  const [cleaning, setCleaning] = createSignal(false);
  const [freed, setFreed] = createSignal<number | null>(null);
  const [toast, setToast] = createSignal<{ text: string; bad?: boolean } | null>(null);
  const [update, setUpdate] = createSignal<string | null>(null);
  const [confirmReset, setConfirmReset] = createSignal(false);
  const [storageSheet, setStorageSheet] = createSignal(false);

  let toastTimer: number | undefined;
  const say = (text: string, bad = false) => {
    setToast({ text, bad });
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => setToast(null), bad ? 6000 : 3200);
  };

  const scanning = () => status()?.running ?? false;
  const buckets = () => summary()?.buckets ?? [];
  const bucket = (id: string) => buckets().find((b) => b.id === id);

  /** New scan results: every bucket starts from its default pick. */
  function useSummary(s: Summary | null) {
    setSummary(s);
    sizes.clear();
    const next: Record<string, Pick> = {};
    for (const b of s?.buckets ?? []) {
      next[b.id] = { all: b.pick.all, except: [...b.pick.except] };
      b.pick.except.forEach((id, i) => sizes.set(id, b.exceptSizes[i] ?? 0));
    }
    setPicks(next);
    setSizesVer((v) => v + 1);
  }

  const totals = (ids: readonly string[]) => {
    sizesVer();
    let bytes = 0;
    let count = 0;
    for (const id of ids) {
      const b = bucket(id);
      const p = picks()[id];
      if (!b || !p) continue;
      const t = pickTotals(b, p, sizes);
      bytes += t.bytes;
      count += t.count;
    }
    return { bytes, count };
  };
  const groupIds = (g: Group) => bucketsOf(g, buckets()).map((b) => b.id);
  const junk = createMemo(() => totals(groupIds("junk")));

  // ---------- permissions, device, settings ----------

  async function refreshPhone() {
    try {
      setPerms(await api.permissions());
    } catch {}
    try {
      setDevice(await api.deviceInfo());
    } catch {}
  }

  async function askFiles() {
    try {
      const p = await api.askFiles();
      setPerms(p);
      if (p.files && !summary() && !scanning()) void scan();
    } catch (e) {
      say(errorText(e), true);
    }
  }

  async function askUsage() {
    try {
      const p = await api.askUsage();
      setPerms(p);
      if (p.usage) void loadApps();
    } catch (e) {
      say(errorText(e), true);
    }
  }

  async function save(patch: Partial<Settings>) {
    const next = normalizeSettings({ ...settings(), ...patch });
    setSettings(next);
    try {
      setSettings(normalizeSettings(await api.setSettings(next)));
    } catch (e) {
      say(errorText(e), true);
    }
  }

  // ---------- scan ----------

  let pollTimer: number | undefined;
  async function poll() {
    try {
      const s = await api.scanStatus();
      setStatus(s);
      if (!s.running) {
        clearInterval(pollTimer);
        pollTimer = undefined;
        if (s.hasResult) useSummary(await api.summary());
      }
    } catch {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  }

  async function scan() {
    if (scanning()) return;
    if (perms() && !perms()!.files) {
      void askFiles();
      return;
    }
    setFreed(null);
    try {
      await api.scanStart();
      setStatus({ running: true, stage: 1, files: 0, bytes: 0, hasResult: !!summary() });
      clearInterval(pollTimer);
      pollTimer = window.setInterval(() => void poll(), 250);
    } catch (e) {
      say(errorText(e), true);
    }
  }

  async function cancelScan() {
    await api.scanCancel().catch(() => {});
  }

  const onMain = () => {
    if (scanning()) void cancelScan();
    else if (summary() && junk().bytes > 0) cleanGroup("junk");
    else void scan();
  };

  // ---------- cleaning ----------

  /** Asks first; nothing is deleted before the user confirms. */
  function cleanGroup(g: Group, only?: string) {
    const ids = only ? [only] : groupIds(g);
    const sel: Record<string, Pick> = {};
    for (const id of ids) if (picks()[id]) sel[id] = picks()[id];
    const t = totals(Object.keys(sel));
    if (t.count === 0) {
      say("Nothing is selected.");
      return;
    }
    const what = t.count === 1 ? "1 item" : `${formatCount(t.count)} items`;
    setConfirm({
      title: `Delete ${what} (${formatSize(t.bytes)})?`,
      note:
        g === "junk"
          ? "Thumbnail caches come back as the gallery needs them. Deleted files don't go to a bin."
          : g === "dupes"
            ? "One copy of each file always stays. Deleted files don't go to a bin."
            : "Deleted files don't go to a bin, so check them first.",
      picks: sel,
    });
  }

  async function doClean() {
    const c = confirm();
    setConfirm(null);
    if (!c || cleaning()) return;
    setCleaning(true);
    try {
      const r = await api.clean(c.picks);
      useSummary(r.summary);
      setFreed((f) => (f ?? 0) + r.outcome.freed);
      const done = `Freed ${formatSize(r.outcome.freed)}`;
      if (r.outcome.failed > 0) say(`${done}. ${r.outcome.failed} left alone: ${r.outcome.firstError ?? ""}`, true);
      else say(done);
      setListKey((k) => k + 1);
      void refreshPhone();
    } catch (e) {
      say(errorText(e), true);
    } finally {
      setCleaning(false);
    }
  }

  // ---------- review lists ----------

  const [listKey, setListKey] = createSignal(0);
  const listBucket = () => {
    const v = view();
    if (!v) return null;
    if (v.bucket) return v.bucket;
    return v.group === "junk" || v.group === "chat" ? null : v.group;
  };
  const [list, setList] = createSignal<Item[]>([]);
  const [listTotal, setListTotal] = createSignal(0);
  const [listLoading, setListLoading] = createSignal(false);

  async function loadList(more = false) {
    const b = listBucket();
    if (!b) return;
    setListLoading(true);
    try {
      const page = await api.items(b, more ? list().length : 0, PAGE);
      for (const i of page.items) sizes.set(i.id, i.size);
      setSizesVer((v) => v + 1);
      setList(more ? [...list(), ...page.items] : page.items);
      setListTotal(page.total);
    } catch (e) {
      say(errorText(e), true);
    } finally {
      setListLoading(false);
    }
  }

  // Reload the list when the view or the results change.
  createEffect(() => {
    listKey();
    const b = listBucket();
    setList([]);
    setListTotal(0);
    if (b) void loadList();
  });

  const toggleItem = (b: string, id: number) => setPicks((p) => ({ ...p, [b]: togglePick(p[b] ?? { all: false, except: [] }, id) }));
  const setBucketAll = (b: Bucket, on: boolean) =>
    setPicks((p) => {
      // Duplicates: "all" still leaves the copy that stays.
      if (b.id === "dupes" && on) return { ...p, [b.id]: { all: true, except: [...b.pick.except] } };
      return { ...p, [b.id]: { all: on, except: [] } };
    });
  const viewIds = () => {
    const v = view();
    if (!v) return [];
    return v.bucket ? [v.bucket] : groupIds(v.group);
  };
  const viewTotals = createMemo(() => totals(viewIds()));
  const viewState = () => {
    const ids = viewIds();
    const states = ids.map((id) => (bucket(id) && picks()[id] ? pickState(bucket(id)!, picks()[id]) : "none"));
    if (states.every((s) => s === "all")) return "all";
    if (states.every((s) => s === "none")) return "none";
    return "some";
  };
  const toggleView = () => {
    const on = viewState() !== "all";
    for (const id of viewIds()) {
      const b = bucket(id);
      if (b) setBucketAll(b, on);
    }
  };
  const viewTitle = () => {
    const v = view();
    if (!v) return "";
    return v.bucket && (v.group === "junk" || v.group === "chat") ? bucketLabel(v.bucket) : GROUPS.find((g) => g.id === v.group)!.label;
  };
  const back = () => {
    const v = view();
    if (v?.bucket && (v.group === "junk" || v.group === "chat")) setView({ group: v.group });
    else setView(null);
  };

  async function openItem(i: Item) {
    if (i.mode !== "file") return;
    try {
      await api.openFile(i.rel);
    } catch (e) {
      say(errorText(e), true);
    }
  }

  // ---------- apps ----------

  const [apps, setApps] = createSignal<AppInfo[] | null>(null);
  const [appsTab, setAppsTab] = createSignal<"caches" | "unused">("caches");
  const [appsLoading, setAppsLoading] = createSignal(false);
  const [appSheet, setAppSheet] = createSignal<{ app: AppInfo; kind: "cache" | "unused" } | null>(null);
  const [confirmCaches, setConfirmCaches] = createSignal(false);

  async function loadApps() {
    if (appsLoading()) return;
    setAppsLoading(true);
    try {
      const r = await api.apps();
      setApps(r.items);
    } catch (e) {
      setApps([]);
      say(errorText(e), true);
    } finally {
      setAppsLoading(false);
    }
  }

  const caches = createMemo(() => cachedApps(apps() ?? []));
  const cacheTotal = () => caches().reduce((s, a) => s + a.cache, 0);
  const unused = createMemo(() => unusedApps(apps() ?? [], settings().unusedDays));

  async function clearAllCaches() {
    setConfirmCaches(false);
    try {
      const before = cacheTotal();
      await api.clearAllCaches();
      await loadApps();
      const gained = before - cacheTotal();
      if (gained > 0) say(`Freed ${formatSize(gained)} of caches`);
      void refreshPhone();
    } catch (e) {
      say(errorText(e), true);
    }
  }

  async function uninstall(a: AppInfo) {
    setAppSheet(null);
    try {
      const r = await api.uninstall(a.pkg);
      if (r.removed) {
        setApps((l) => (l ?? []).filter((x) => x.pkg !== a.pkg));
        say(`${a.name} uninstalled`);
        void refreshPhone();
      }
    } catch (e) {
      say(errorText(e), true);
    }
  }

  async function openAppInfo(a: AppInfo) {
    setAppSheet(null);
    try {
      await api.openAppInfo(a.pkg);
    } catch (e) {
      say(errorText(e), true);
    }
  }

  const goApps = (t: "caches" | "unused") => {
    setAppsTab(t);
    setTab("apps");
    if (!apps()) void loadApps();
  };

  // ---------- updates ----------

  async function checkUpdate(manual = false) {
    try {
      const u = await api.checkUpdate();
      const current = version() || (await getVersion().catch(() => ""));
      if (u.available && isNewer(u.tag, current)) {
        if (manual || localStorage.getItem("cleen.skipUpdate") !== u.tag) setUpdate(u.tag);
      } else if (manual) say("Cleen is up to date");
    } catch (e) {
      if (manual) say(`Couldn't check for updates: ${errorText(e)}`, true);
    }
  }

  async function downloadUpdate() {
    setUpdate(null);
    try {
      await api.openUpdate();
    } catch (e) {
      say(errorText(e), true);
    }
  }

  onMount(async () => {
    try {
      setSettings(normalizeSettings(await api.getSettings()));
    } catch {}
    getVersion().then(setVersion, () => {});
    await refreshPhone();
    try {
      const s = await api.scanStatus();
      setStatus(s);
      if (s.running) pollTimer = window.setInterval(() => void poll(), 250);
      else if (s.hasResult) useSummary(await api.summary());
    } catch {}
    void checkUpdate();
    const onVisible = () => {
      if (document.hidden) return;
      void refreshPhone();
      if (tab() === "apps") void loadApps();
    };
    document.addEventListener("visibilitychange", onVisible);
    onCleanup(() => {
      clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
    });
  });

  // ---------- view ----------

  const used = () => (device() ? Math.max(0, device()!.total - device()!.free) : 0);
  const big = (): [string, string] => {
    if (scanning()) return [formatCount(status()?.files ?? 0), "files"];
    if (summary()) return sizeParts(junk().bytes);
    if (device()) return sizeParts(device()!.free);
    return ["–", ""];
  };
  const caption = () => {
    if (scanning()) return status()?.stage === 2 ? "Comparing duplicates… tap to stop" : "Looking through your files… tap to stop";
    if (cleaning()) return "Cleaning…";
    if (summary()) {
      if (junk().bytes > 0) return "of junk ready · tap to clean";
      return freed() ? `Freed ${formatSize(freed()!)} · all clean` : "No junk left · tap to scan";
    }
    if (perms() && !perms()!.files) return "Allow access to your files to start";
    return device() ? `free of ${formatSize(device()!.total)} · tap to scan` : "Tap to scan";
  };

  /** Storage bar segments: each kind of file, then everything else used, then free. */
  const segments = createMemo(() => {
    const d = device();
    if (!d || d.total <= 0) return [];
    const s = summary();
    const out: { id: string; pct: number }[] = [];
    let known = 0;
    if (s) {
      for (const k of KIND_ORDER) {
        const v = s.kinds[k] ?? 0;
        if (v <= 0) continue;
        known += v;
        out.push({ id: k, pct: (v / d.total) * 100 });
      }
    }
    out.push({ id: "system", pct: (Math.max(0, used() - known) / d.total) * 100 });
    return out;
  });

  const groupBytes = (g: Group) => {
    sizesVer();
    return bucketsOf(g, buckets()).reduce((s, b) => s + b.bytes, 0);
  };
  const groupCount = (g: Group) => bucketsOf(g, buckets()).reduce((s, b) => s + b.count - (b.id === "dupes" ? b.pick.except.length : 0), 0);

  return (
    <div class="app">
      <main class="page">
        <Show when={tab() === "clean"}>
          <section class="clean" classList={{ busy: scanning() || cleaning(), ready: !!summary() && junk().bytes > 0 }}>
            <header class="brand">
              <span class="dot" />
              Cleen
            </header>

            <div class="deck">
              <div class="big">
                {big()[0]}
                <span class="unit">{big()[1]}</span>
              </div>
              <div class="caption">{caption()}</div>
              <button type="button" class="main-btn" aria-label={scanning() ? "Stop the scan" : summary() && junk().bytes > 0 ? "Clean junk" : "Scan"} disabled={cleaning()} onClick={onMain}>
                <span class="core">
                  <IconSpark size={40} />
                </span>
              </button>
              <Show when={summary() && !scanning()}>
                <button type="button" class="link-btn again" onClick={() => void scan()}>
                  Scan again
                </button>
              </Show>
            </div>

            <Show when={device()}>
              <button type="button" class="storage" onClick={() => setStorageSheet(true)}>
                <span class="bar">
                  <For each={segments()}>{(s) => <span class={`seg ${s.id}`} style={{ width: `${s.pct}%` }} />}</For>
                </span>
                <span class="storage-text">
                  <span>{formatSize(used())} used</span>
                  <span>{formatSize(device()!.free)} free</span>
                </span>
              </button>
            </Show>

            <Show when={perms() && !perms()!.files}>
              <div class="card">
                <span class="ic">
                  <IconLock />
                </span>
                <span class="text">
                  Access to your files
                  <small>Cleen looks through your storage to find junk, big and duplicate files. Nothing leaves your phone, and nothing is deleted without asking you.</small>
                </span>
                <button type="button" class="btn primary" onClick={() => void askFiles()}>
                  Allow
                </button>
              </div>
            </Show>

            <Show when={summary() && !scanning()}>
              <div class="group cats">
                <For each={GROUPS}>
                  {(g) => {
                    const GIcon = GROUP_ICON[g.id];
                    return (
                      <button type="button" class="row choice cat" disabled={groupCount(g.id) === 0} onClick={() => setView({ group: g.id })}>
                        <span class="ic">
                          <GIcon />
                        </span>
                        <span class="text">
                          {g.label}
                          <small>{groupCount(g.id) === 0 ? "Nothing found" : g.id === "junk" ? `${formatSize(junk().bytes)} selected` : `${formatCount(groupCount(g.id))} ${groupCount(g.id) === 1 ? "file" : "files"}`}</small>
                        </span>
                        <span class="value">{groupCount(g.id) === 0 ? "" : formatSize(groupBytes(g.id))}</span>
                        <IconChevron />
                      </button>
                    );
                  }}
                </For>
              </div>
              <div class="group cats">
                <button type="button" class="row choice cat" onClick={() => goApps("caches")}>
                  <span class="ic">
                    <IconApps />
                  </span>
                  <span class="text">
                    App caches
                    <small>Cleared through Android, app by app or all at once.</small>
                  </span>
                  <IconChevron />
                </button>
                <button type="button" class="row choice cat" onClick={() => goApps("unused")}>
                  <span class="ic">
                    <IconClock />
                  </span>
                  <span class="text">
                    Unused apps
                    <small>Apps you haven't opened for {settings().unusedDays} days.</small>
                  </span>
                  <IconChevron />
                </button>
              </div>
            </Show>

            <Show when={!summary() && !scanning() && perms()?.files}>
              <p class="hint">Scan looks for junk, large files, old downloads, duplicates and chat media. You review everything before anything is deleted.</p>
            </Show>
          </section>
        </Show>

        <Show when={tab() === "apps"}>
          <section class="apps">
            <header class="page-head">
              <h1>Apps</h1>
              <button type="button" class="icon-btn" aria-label="Refresh" disabled={appsLoading()} onClick={() => void loadApps()}>
                <IconRefresh />
              </button>
            </header>

            <Show when={perms() && !perms()!.usage}>
              <div class="card">
                <span class="ic">
                  <IconLock />
                </span>
                <span class="text">
                  Usage access
                  <small>Lets Cleen see each app's size, its cache and when you last opened it. Nothing leaves your phone.</small>
                </span>
                <button type="button" class="btn primary" onClick={() => void askUsage()}>
                  Allow
                </button>
              </div>
            </Show>

            <div class="mode">
              <span class="mode-pill" classList={{ right: appsTab() === "unused" }} />
              <button type="button" classList={{ on: appsTab() === "caches" }} onClick={() => setAppsTab("caches")}>
                Caches
              </button>
              <button type="button" classList={{ on: appsTab() === "unused" }} onClick={() => setAppsTab("unused")}>
                Unused
              </button>
            </div>

            <Show when={apps() === null}>
              <p class="empty">{appsLoading() ? "Looking at your apps…" : ""}</p>
            </Show>

            <Show when={apps() !== null && appsTab() === "caches"}>
              <Show when={perms()?.usage}>
                <div class="total">
                  <span class="text">
                    <span class="big small">
                      {sizeParts(cacheTotal())[0]}
                      <span class="unit">{sizeParts(cacheTotal())[1]}</span>
                    </span>
                    <small>in app caches</small>
                  </span>
                  <Show when={(perms()?.sdk ?? 0) >= 30}>
                    <button type="button" class="btn primary" disabled={cacheTotal() === 0} onClick={() => setConfirmCaches(true)}>
                      Clear all
                    </button>
                  </Show>
                </div>
              </Show>
              <Show when={caches().length > 0} fallback={<p class="empty">{perms()?.usage ? "No app has a cache to clear." : "Allow usage access to see app caches."}</p>}>
                <ul class="items">
                  <For each={caches()}>
                    {(a) => (
                      <li>
                        <button type="button" class="item" onClick={() => setAppSheet({ app: a, kind: "cache" })}>
                          <AppIcon pkg={a.pkg} />
                          <span class="item-info">
                            <span class="item-name">{a.name}</span>
                            <small>{formatSize(a.cache)} cache</small>
                          </span>
                          <IconChevron />
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>

            <Show when={apps() !== null && appsTab() === "unused"}>
              <Show when={unused().length > 0} fallback={<p class="empty">{perms()?.usage ? `Every app was opened in the last ${settings().unusedDays} days.` : "Allow usage access to see which apps you don't use."}</p>}>
                <ul class="items">
                  <For each={unused()}>
                    {(a) => (
                      <li>
                        <button type="button" class="item" onClick={() => setAppSheet({ app: a, kind: "unused" })}>
                          <AppIcon pkg={a.pkg} />
                          <span class="item-info">
                            <span class="item-name">{a.name}</span>
                            <small>
                              {a.lastUsed > 0 ? `Last used ${formatAgo(a.lastUsed)}` : `Not opened since ${formatDate(a.installed)}`}
                              <Show when={a.size > 0}>{` · ${formatSize(a.size + Math.max(0, a.cache))}`}</Show>
                            </small>
                          </span>
                          <IconChevron />
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </section>
        </Show>

        <Show when={tab() === "settings"}>
          <section class="settings">
            <header class="page-head">
              <h1>Settings</h1>
              <button type="button" class="icon-btn" aria-label="Reset all settings" onClick={() => setConfirmReset(true)}>
                <IconReset />
              </button>
            </header>

            <h2>Access</h2>
            <div class="group">
              <button type="button" class="row info choice" disabled={perms()?.files} onClick={() => void askFiles()}>
                <span class="text">
                  All files
                  <small>To find and remove junk in your storage.</small>
                </span>
                <span class="value" classList={{ link: !perms()?.files, good: perms()?.files }}>
                  {perms()?.files ? "Allowed" : "Allow"}
                </span>
              </button>
              <button type="button" class="row info choice" disabled={perms()?.usage} onClick={() => void askUsage()}>
                <span class="text">
                  Usage access
                  <small>For app sizes, caches and last use.</small>
                </span>
                <span class="value" classList={{ link: !perms()?.usage, good: perms()?.usage }}>
                  {perms()?.usage ? "Allowed" : "Allow"}
                </span>
              </button>
            </div>

            <h2>Cleaning</h2>
            <div class="group">
              <div class="row col">
                <span class="label">Large files from</span>
                <Segments label="Large files from" value={settings().largeMinMb} options={LARGE_SIZES.map((v) => ({ id: v, label: `${v} MB` }))} onChange={(v) => save({ largeMinMb: v })} />
              </div>
              <div class="row col">
                <span class="label">Old downloads after</span>
                <Segments label="Old downloads after" value={settings().oldDays} options={OLD_DAYS.map((v) => ({ id: v, label: v === 365 ? "1 year" : `${v} days` }))} onChange={(v) => save({ oldDays: v })} />
              </div>
              <div class="row col">
                <span class="label">Unused apps after</span>
                <Segments label="Unused apps after" value={settings().unusedDays} options={UNUSED_DAYS.map((v) => ({ id: v, label: `${v} days` }))} onChange={(v) => save({ unusedDays: v })} />
              </div>
              <div class="row col">
                <span class="label">Duplicates: keep the</span>
                <Segments label="Duplicates: keep the" value={settings().keep} options={KEEPS} onChange={(v) => save({ keep: v })} />
              </div>
              <div class="row">
                <span class="text">
                  Select installer files
                  <small>Tick downloaded APKs with the rest of the junk.</small>
                </span>
                <Switch label="Select installer files" on={settings().selectApks} onChange={(v) => save({ selectApks: v })} />
              </div>
            </div>
            <p class="about">Changes apply to the next scan. Cleen never deletes without asking, and leaves any file that changed since the scan.</p>

            <h2>About</h2>
            <div class="group">
              <div class="row info">
                <span class="label">Version</span>
                <span class="value">{version() || "…"}</span>
              </div>
              <div class="row info">
                <span class="label">License</span>
                <span class="value">AGPL-3.0</span>
              </div>
              <button type="button" class="row info choice" onClick={() => void checkUpdate(true)}>
                <span class="label">Updates</span>
                <span class="value link">
                  <IconDownload />
                  Check now
                </span>
              </button>
              <button type="button" class="row info choice" onClick={() => api.openSource().catch((e) => say(errorText(e), true))}>
                <span class="label">Source code</span>
                <span class="value link">
                  <IconGitHub />
                  GitHub
                </span>
              </button>
            </div>

            <Show when={device()}>
              {(d) => (
                <>
                  <h2>This phone</h2>
                  <div class="group">
                    <div class="row info">
                      <span class="label">Model</span>
                      <span class="value">{d().model}</span>
                    </div>
                    <div class="row info">
                      <span class="label">Android</span>
                      <span class="value">{androidName(d().sdk).replace("Android ", "")}</span>
                    </div>
                    <div class="row info">
                      <span class="label">Storage</span>
                      <span class="value">{formatSize(d().total)}</span>
                    </div>
                    <div class="row info">
                      <span class="label">Free</span>
                      <span class="value">{formatSize(d().free)}</span>
                    </div>
                  </div>
                </>
              )}
            </Show>
          </section>
        </Show>
      </main>

      <nav class="tabbar" aria-label="Cleen">
        <button type="button" classList={{ on: tab() === "clean" }} onClick={() => setTab("clean")}>
          <span class="tab-ic" classList={{ live: scanning() }}>
            <IconSpark />
          </span>
          Clean
        </button>
        <button
          type="button"
          classList={{ on: tab() === "apps" }}
          onClick={() => {
            setTab("apps");
            if (!apps()) void loadApps();
          }}
        >
          <IconApps />
          Apps
        </button>
        <button type="button" classList={{ on: tab() === "settings" }} onClick={() => setTab("settings")}>
          <IconGear />
          Settings
        </button>
      </nav>

      <Show when={view()}>
        {(v) => (
          <div class="review">
            <header class="page-head">
              <button type="button" class="icon-btn" aria-label="Back" onClick={back}>
                <IconBack />
              </button>
              <h1>{viewTitle()}</h1>
              <button type="button" class="icon-btn" aria-label={viewState() === "all" ? "Select none" : "Select all"} onClick={toggleView}>
                <Tick state={viewState()} />
              </button>
            </header>

            <div class="review-body">
              <Show when={!listBucket()}>
                <p class="lead">{GROUPS.find((g) => g.id === v().group)?.note}</p>
                <div class="group">
                  <For each={bucketsOf(v().group, buckets())}>
                    {(b) => (
                      <div class="row bucket">
                        <button type="button" class="tick-btn" aria-label={`Select ${bucketLabel(b.id)}`} onClick={() => setBucketAll(b, pickState(b, picks()[b.id] ?? { all: false, except: [] }) !== "all")}>
                          <Tick state={pickState(b, picks()[b.id] ?? { all: false, except: [] })} />
                        </button>
                        <button type="button" class="bucket-main" onClick={() => setView({ group: v().group, bucket: b.id })}>
                          <span class="text">
                            {bucketLabel(b.id)}
                            <small>
                              {formatCount(b.count)} {b.count === 1 ? "item" : "items"} · {formatSize(b.bytes)}
                            </small>
                          </span>
                          <IconChevron />
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={listBucket()}>
                {(b) => (
                  <>
                    <Show when={bucketNote(b())}>
                      <p class="lead">{bucketNote(b())}</p>
                    </Show>
                    <ul class="items">
                      <For each={list()}>
                        {(i, n) => (
                          <>
                            <Show when={i.bucket === "dupes" && (n() === 0 || list()[n() - 1].group !== i.group)}>
                              <li class="set-head">
                                Set {i.group} · {formatSize(i.size)} each
                              </li>
                            </Show>
                            <li classList={{ sel: hasPick(picks()[b()] ?? { all: false, except: [] }, i.id) }}>
                              <button type="button" class="thumb-btn" aria-label="Open" disabled={i.mode !== "file"} onClick={() => void openItem(i)}>
                                <Thumb item={i} />
                              </button>
                              <button type="button" class="item" onClick={() => toggleItem(b(), i.id)}>
                                <span class="item-info">
                                  <span class="item-name">{i.mode === "file" ? i.name : i.rel}</span>
                                  <small>
                                    <Show when={i.keep}>
                                      <span class="tag">Stays</span>
                                    </Show>
                                    {i.mode === "empty"
                                      ? "Empty folder"
                                      : i.mode === "file"
                                        ? `${formatSize(i.size)} · ${formatDate(i.mtimeMs)} · ${folderOf(i.rel)}`
                                        : `${formatCount(i.count)} files · ${formatSize(i.size)}`}
                                  </small>
                                </span>
                                <Tick state={hasPick(picks()[b()] ?? { all: false, except: [] }, i.id) ? "all" : "none"} />
                              </button>
                            </li>
                          </>
                        )}
                      </For>
                    </ul>
                    <Show when={list().length < listTotal()}>
                      <button type="button" class="link-btn more" disabled={listLoading()} onClick={() => void loadList(true)}>
                        Show more ({formatCount(listTotal() - list().length)})
                      </button>
                    </Show>
                    <Show when={list().length > 0}>
                      <p class="hint">Tap a picture to open it. Tap a row to select it.</p>
                    </Show>
                  </>
                )}
              </Show>
            </div>

            <div class="review-foot">
              <button type="button" class="btn danger wide" disabled={viewTotals().count === 0 || cleaning()} onClick={() => cleanGroup(v().group, v().bucket)}>
                <IconTrash />
                {viewTotals().count === 0 ? "Nothing selected" : `Delete ${formatCount(viewTotals().count)} · ${formatSize(viewTotals().bytes)}`}
              </button>
            </div>
          </div>
        )}
      </Show>

      <Show when={confirm()}>
        {(c) => (
          <div class="sheet-wrap" onClick={() => setConfirm(null)}>
            <div class="sheet" onClick={(e) => e.stopPropagation()}>
              <h3 class="sheet-title">{c().title}</h3>
              <ul class="sheet-list">
                <For each={Object.keys(c().picks)}>
                  {(id) => {
                    const t = () => (bucket(id) ? pickTotals(bucket(id)!, c().picks[id], sizes) : { bytes: 0, count: 0 });
                    return (
                      <Show when={t().count > 0}>
                        <li>
                          <span>{bucketLabel(id)}</span>
                          <span>{formatSize(t().bytes)}</span>
                        </li>
                      </Show>
                    );
                  }}
                </For>
              </ul>
              <p class="sheet-note">{c().note}</p>
              <div class="sheet-btns">
                <button type="button" class="btn" onClick={() => setConfirm(null)}>
                  Cancel
                </button>
                <button type="button" class="btn danger" onClick={() => void doClean()}>
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>

      <Show when={storageSheet() && device()}>
        <div class="sheet-wrap" onClick={() => setStorageSheet(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <h3 class="sheet-title">Storage</h3>
            <ul class="sheet-list">
              <Show when={summary()}>
                <For each={KIND_ORDER.filter((k) => (summary()!.kinds[k] ?? 0) > 0)}>
                  {(k) => (
                    <li>
                      <span>
                        <span class={`key ${k}`} />
                        {KIND_LABEL[k]}
                      </span>
                      <span>{formatSize(summary()!.kinds[k])}</span>
                    </li>
                  )}
                </For>
              </Show>
              <li>
                <span>
                  <span class="key system" />
                  {summary() ? "Apps and system" : "Used"}
                </span>
                <span>{formatSize(summary() ? Math.max(0, used() - summary()!.bytes) : used())}</span>
              </li>
              <li>
                <span>
                  <span class="key free" />
                  Free
                </span>
                <span>{formatSize(device()!.free)}</span>
              </li>
            </ul>
            <Show when={!summary()}>
              <p class="sheet-note">Scan to see what your files are made of.</p>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={appSheet()}>
        {(s) => (
          <div class="sheet-wrap" onClick={() => setAppSheet(null)}>
            <div class="sheet" onClick={(e) => e.stopPropagation()}>
              <div class="sheet-app">
                <AppIcon pkg={s().app.pkg} />
                <span class="text">
                  <h3 class="sheet-title">{s().app.name}</h3>
                  <small>
                    {s().kind === "cache"
                      ? `${formatSize(s().app.cache)} cache`
                      : s().app.lastUsed > 0
                        ? `Last used ${formatAgo(s().app.lastUsed)}`
                        : `Not opened since ${formatDate(s().app.installed)}`}
                  </small>
                </span>
              </div>
              <p class="sheet-note">
                {s().kind === "cache" ? "Android opens the app's page: tap Storage, then Clear cache. Your data and sign-ins stay." : "Android asks you to confirm. The app and its data are removed."}
              </p>
              <div class="sheet-btns">
                <Show
                  when={s().kind === "unused"}
                  fallback={
                    <button type="button" class="btn primary" onClick={() => void openAppInfo(s().app)}>
                      <IconOpen /> Clear cache
                    </button>
                  }
                >
                  <button type="button" class="btn" onClick={() => void openAppInfo(s().app)}>
                    App info
                  </button>
                  <button type="button" class="btn danger" onClick={() => void uninstall(s().app)}>
                    Uninstall
                  </button>
                </Show>
              </div>
            </div>
          </div>
        )}
      </Show>

      <Show when={confirmCaches()}>
        <div class="sheet-wrap" onClick={() => setConfirmCaches(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <h3 class="sheet-title">Clear every app's cache?</h3>
            <p>About {formatSize(cacheTotal())}. Android asks you to confirm. Apps keep your data and sign-ins, and rebuild their caches as needed.</p>
            <div class="sheet-btns">
              <button type="button" class="btn" onClick={() => setConfirmCaches(false)}>
                Cancel
              </button>
              <button type="button" class="btn primary" onClick={() => void clearAllCaches()}>
                Continue
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={update()}>
        {(tag) => (
          <div class="sheet-wrap" onClick={() => setUpdate(null)}>
            <div class="sheet" onClick={(e) => e.stopPropagation()}>
              <h3 class="sheet-title">Cleen {tag().replace(/^v/i, "")} is out</h3>
              <p>You have {version()}. Download the new version and open it to update.</p>
              <div class="sheet-btns">
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    localStorage.setItem("cleen.skipUpdate", tag());
                    setUpdate(null);
                  }}
                >
                  Later
                </button>
                <button type="button" class="btn primary" onClick={() => void downloadUpdate()}>
                  <IconDownload /> Download
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>

      <Show when={confirmReset()}>
        <div class="sheet-wrap" onClick={() => setConfirmReset(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <p>Put every setting back to its default?</p>
            <div class="sheet-btns">
              <button type="button" class="btn" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
              <button
                type="button"
                class="btn primary"
                onClick={async () => {
                  setConfirmReset(false);
                  try {
                    setSettings(normalizeSettings(await api.resetSettings()));
                    say("Settings reset");
                  } catch (e) {
                    say(errorText(e), true);
                  }
                }}
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={toast()}>
        {(t) => (
          <div class="toast" classList={{ bad: t().bad }} role="status">
            {t().text}
          </div>
        )}
      </Show>
    </div>
  );
}

