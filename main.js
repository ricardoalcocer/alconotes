'use strict';

const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, shell, nativeTheme, protocol, screen, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { installContextMenu } = require('./context-menu');

const isMac = process.platform === 'darwin';

// Local images dropped/pasted into the editor are copied into a sidecar
// `<note>.assets/` folder and referenced by a relative path in the Markdown.
// The preview can't load those via file:// (blocked by CSP), so they're served
// through this privileged `asset://` scheme instead. Must be registered before
// the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: 'asset', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const IMAGE_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
  heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', ico: 'image/x-icon',
};

// Test hook: lets smoke tests point the app at a throwaway data dir.
if (process.env.ALCONOTES_USER_DATA) app.setPath('userData', process.env.ALCONOTES_USER_DATA);

// ---- The perpetual notebook, now with tabs --------------------------------
// Unsaved "notebook" tabs are auto-persisted under userData/notebooks/, and
// the tab layout (notebook tabs + file tabs + active tab) lives in
// userData/session.json, so the app reopens exactly where you left off.
const USER_DATA = app.getPath('userData');
const NOTEBOOKS_DIR = path.join(USER_DATA, 'notebooks');
const SESSION_PATH = path.join(USER_DATA, 'session.json');
const LEGACY_SCRATCH_PATH = path.join(USER_DATA, 'scratch.md');

const SETTINGS_PATH = path.join(USER_DATA, 'settings.json');

// ---- Safety net -----------------------------------------------------------
// Closed notebook tabs are moved to notebooks/.trash/ instead of being
// deleted, and the whole notebook set is snapshotted into userData/backups/
// at launch and hourly while running. Both are size-capped, newest kept.
const BACKUPS_DIR = path.join(USER_DATA, 'backups');
const BACKUP_INTERVAL_MS = 60 * 60 * 1000;
const BACKUP_KEEP = 20;
const TRASH_KEEP = 50;

// One-time migration: the app used to be called AlcoNotes, and the userData
// folder follows the product name. Copy the old data over on first launch
// (the old folder is left in place as a backup). The env overrides exist for
// tests; a test dir without an explicit old-dir skips migration entirely.
const OLD_USER_DATA = process.env.ALCONOTES_OLD_USER_DATA
  || path.join(app.getPath('appData'), 'AlcoNotes');
const SKIP_MIGRATION = !!process.env.ALCONOTES_USER_DATA && !process.env.ALCONOTES_OLD_USER_DATA;

function migrateLegacyUserData() {
  try {
    if (SKIP_MIGRATION) return;
    if (fs.existsSync(SESSION_PATH)) return;         // already migrated / fresh data exists
    if (!fs.existsSync(OLD_USER_DATA)) return;       // nothing to migrate
    fs.mkdirSync(USER_DATA, { recursive: true });
    for (const entry of ['session.json', 'settings.json', 'scratch.md']) {
      const src = path.join(OLD_USER_DATA, entry);
      const dst = path.join(USER_DATA, entry);
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst);
    }
    const oldNotebooks = path.join(OLD_USER_DATA, 'notebooks');
    if (fs.existsSync(oldNotebooks)) {
      fs.mkdirSync(NOTEBOOKS_DIR, { recursive: true });
      for (const f of fs.readdirSync(oldNotebooks)) {
        const dst = path.join(NOTEBOOKS_DIR, f);
        if (!fs.existsSync(dst)) fs.copyFileSync(path.join(oldNotebooks, f), dst);
      }
    }
  } catch (err) {
    console.error('legacy data migration failed:', err);
  }
}
migrateLegacyUserData();

const NOTEBOOK_ID_RE = /^nb-[a-z0-9]+$/;
// Appearance. The first three ride on nativeTheme.themeSource, which drives
// prefers-color-scheme in the renderer and repaints the native chrome to match.
//
// A theme that is more than a light-or-dark palette can't be asked for that way
// — there is no media query for "sheet of paper" — so it is pushed to the
// renderer as an attribute instead, and has to declare which side of the light
// line it sits on so the traffic lights and menus underneath still match.
const THEMES = ['system', 'light', 'dark', 'paper', 'slate'];
const CSS_THEMES = new Set(['paper', 'slate']);
const NATIVE_SOURCE = { paper: 'light', slate: 'dark' };
// What the window is painted before the first frame arrives, so a launch or a
// theme switch doesn't flash the wrong colour.
const THEME_BG = { light: '#ffffff', dark: '#1e1e1e', paper: '#faf6e9', slate: '#2c3230' };

const MD_FILTERS = [
  { name: 'Markdown', extensions: ['md', 'markdown'] },
  { name: 'All Files', extensions: ['*'] },
];

function notebookPath(id) {
  return path.join(NOTEBOOKS_DIR, `${id}.md`);
}

function readTextSafe(p) {
  try {
    return fs.readFileSync(p, 'utf-8');
  } catch {
    return null;
  }
}

function writeNotebook(id, content) {
  if (!NOTEBOOK_ID_RE.test(id)) return;
  try {
    fs.mkdirSync(NOTEBOOKS_DIR, { recursive: true });
    fs.writeFileSync(notebookPath(id), content, 'utf-8');
  } catch (err) {
    console.error('notebook save failed:', err);
  }
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Drop all but the `keep` newest entries in a directory.
function pruneDir(dir, keep) {
  try {
    fs.readdirSync(dir)
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
      .slice(keep)
      .forEach(({ f }) => fs.rmSync(path.join(dir, f), { recursive: true, force: true }));
  } catch {}
}

const TRASH_DIR = path.join(NOTEBOOKS_DIR, '.trash');

function deleteNotebook(id) {
  if (!NOTEBOOK_ID_RE.test(id)) return;
  try {
    const src = notebookPath(id);
    if (!fs.existsSync(src)) return;
    const ts = timestamp();
    fs.mkdirSync(TRASH_DIR, { recursive: true });
    fs.renameSync(src, path.join(TRASH_DIR, `${id}-${ts}.md`));
    const assets = assetsDirFor(src);
    if (fs.existsSync(assets)) fs.renameSync(assets, path.join(TRASH_DIR, `${id}-${ts}.assets`));
    pruneDir(TRASH_DIR, TRASH_KEEP);
  } catch (err) {
    console.error('notebook trash failed:', err);
  }
}

function backupNow() {
  try {
    if (!fs.existsSync(SESSION_PATH) && !fs.existsSync(NOTEBOOKS_DIR)) return;
    const dest = path.join(BACKUPS_DIR, timestamp());
    fs.mkdirSync(dest, { recursive: true });
    if (fs.existsSync(SESSION_PATH)) fs.copyFileSync(SESSION_PATH, path.join(dest, 'session.json'));
    if (fs.existsSync(NOTEBOOKS_DIR)) {
      for (const f of fs.readdirSync(NOTEBOOKS_DIR)) {
        if (f.endsWith('.md')) fs.copyFileSync(path.join(NOTEBOOKS_DIR, f), path.join(dest, f));
      }
    }
    pruneDir(BACKUPS_DIR, BACKUP_KEEP);
  } catch (err) {
    console.error('backup failed:', err);
  }
}

// ---- Sidecar image assets -------------------------------------------------
// Resolve a tab descriptor ({kind, id?, path?}) to the note's on-disk path.
// File tabs live wherever the user saved them; notebook tabs live under
// userData/notebooks/. Either way, images go in a sibling `<name>.assets/`.
function notePathFor(tab) {
  if (!tab || typeof tab !== 'object') return null;
  if (tab.kind === 'file' && typeof tab.path === 'string' && tab.path) return tab.path;
  if (tab.kind === 'scratch' && NOTEBOOK_ID_RE.test(String(tab.id))) return notebookPath(String(tab.id));
  return null;
}

function assetsDirFor(notePath) {
  const dir = path.dirname(notePath);
  const stem = path.basename(notePath, path.extname(notePath));
  return path.join(dir, `${stem}.assets`);
}

function baseDirFor(tab) {
  const notePath = notePathFor(tab);
  return notePath ? path.dirname(notePath) : null;
}

// Copy raw image bytes into the note's sidecar assets folder, named by a short
// content hash so identical drops/pastes de-duplicate. Returns the path to
// embed in Markdown (relative to the note) plus the absolute path.
function saveImageAsset(tab, bytes, ext) {
  const notePath = notePathFor(tab);
  if (!notePath) return { error: 'no note context' };
  const buf = Buffer.from(bytes);
  if (!buf.length) return { error: 'empty image' };
  const safeExt = String(ext || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
  const fileName = `${hash}.${safeExt}`;
  const assetsDir = assetsDirFor(notePath);
  const absPath = path.join(assetsDir, fileName);
  try {
    fs.mkdirSync(assetsDir, { recursive: true });
    if (!fs.existsSync(absPath)) fs.writeFileSync(absPath, buf);
  } catch (err) {
    return { error: String(err.message || err) };
  }
  // Forward slashes keep the Markdown portable across platforms.
  const relPath = path.relative(path.dirname(notePath), absPath).split(path.sep).join('/');
  return { relPath, absPath };
}

function writeSession(session) {
  try {
    fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(SESSION_PATH, JSON.stringify(session, null, 2), 'utf-8');
  } catch (err) {
    console.error('session save failed:', err);
  }
}

function readSession() {
  const raw = readTextSafe(SESSION_PATH);
  if (raw) {
    try {
      const s = JSON.parse(raw);
      if (Array.isArray(s.tabs)) return s;
    } catch {}
  }
  // First run (or corrupt session): migrate the pre-tabs single scratch.md
  // into the first notebook tab. The legacy file is left in place as a backup.
  const legacy = readTextSafe(LEGACY_SCRATCH_PATH);
  writeNotebook('nb-1', legacy || '');
  const session = { tabs: [{ kind: 'scratch', id: 'nb-1', name: 'Notebook' }], active: 0 };
  writeSession(session);
  return session;
}

function readSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  try {
    fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify({ ...readSettings(), ...patch }, null, 2), 'utf-8');
  } catch (err) {
    console.error('settings save failed:', err);
  }
}

let themePref = THEMES.includes(readSettings().theme) ? readSettings().theme : 'system';

// The part of the choice the renderer has to be told about by hand. 'system',
// 'light' and 'dark' come through the media query on their own and leave this
// empty, which is also how a window returns to plain light or dark.
function cssTheme() {
  return CSS_THEMES.has(themePref) ? themePref : '';
}

function themeBackground() {
  if (THEME_BG[themePref]) return THEME_BG[themePref];
  return nativeTheme.shouldUseDarkColors ? THEME_BG.dark : THEME_BG.light;
}

function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  themePref = theme;
  nativeTheme.themeSource = NATIVE_SOURCE[theme] || theme;
  writeSettings({ theme });
  // Every window, not just the notebook: the quick-capture panel borrows the
  // app's palette, and a panel still on yesterday's theme would look like a
  // window from another program.
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    win.setBackgroundColor(themeBackground());
    win.webContents.send('theme:changed', cssTheme());
  }
}

// Float the notebook over every other window — the sticky note that stays
// stuck. 'floating' level keeps it above normal windows without fighting
// full-screen apps.
let alwaysOnTop = !!readSettings().alwaysOnTop;

function setAlwaysOnTop(v) {
  alwaysOnTop = !!v;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(alwaysOnTop, 'floating');
  writeSettings({ alwaysOnTop });
}

// The window reopens where you left it. Bounds are validated against the
// current displays so a disconnected monitor can't strand the window
// off-screen — then we fall back to the default size, centered.
function savedWindowBounds() {
  const b = readSettings().windowBounds;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return null;
  if (b.width < 480 || b.height < 320) return null;
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const ix = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
    const iy = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
    return ix > 120 && iy > 80;
  });
  return visible ? b : null;
}

/** @type {BrowserWindow | null} */
let mainWindow = null;

// Files requested via `open-file` (macOS "Open With") before app is ready.
const pendingOpenFiles = [];
let appReady = false;

function createWindow() {
  const bounds = savedWindowBounds();
  const win = new BrowserWindow({
    width: bounds ? bounds.width : 900,
    height: bounds ? bounds.height : 720,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 480,
    minHeight: 320,
    show: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    backgroundColor: themeBackground(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });

  win.loadFile('index.html');
  if (alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
  installContextMenu(win);

  // window.open from the renderer (preview links, ⌘-click in the editor)
  // goes to the default browser — never a new Electron window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());

  // Remember geometry as it changes (debounced) and once more on close.
  // getNormalBounds() sees through maximization; full screen is skipped.
  let boundsTimer = null;
  const rememberBounds = () => {
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      if (!win.isDestroyed() && !win.isFullScreen()) writeSettings({ windowBounds: win.getNormalBounds() });
    }, 400);
  };
  win.on('resize', rememberBounds);
  win.on('move', rememberBounds);
  win.on('close', () => {
    if (!win.isFullScreen()) writeSettings({ windowBounds: win.getNormalBounds() });
  });

  // Notebook tabs are auto-persisted; only dirty FILE tabs prompt on close.
  win.on('close', (e) => {
    if (win.__forceClose) return;
    const dirty = win.__dirtyFiles || [];
    if (!dirty.length) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: [dirty.length === 1 ? 'Save' : 'Save All', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: dirty.length === 1
        ? `Do you want to save the changes you made to ${dirty[0]}?`
        : `You have unsaved changes in ${dirty.length} documents.`,
      detail: `${dirty.join('\n')}\n\nYour changes will be lost if you don't save them.`,
    });
    if (choice === 0) {
      win.webContents.send('window:saveAllAndClose');
    } else if (choice === 1) {
      win.__forceClose = true;
      win.close();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  mainWindow = win;
  return win;
}

// Run `fn(win)` against the app window, creating it (and waiting for its
// renderer) if needed.
function withWindow(fn) {
  const win = mainWindow || createWindow();
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => fn(win));
  } else {
    fn(win);
  }
  return win;
}

// ---- Menu bar (tray) icon ---------------------------------------------------
// Buffer keeps running when the window closes (standard macOS behavior); the
// tray icon makes that useful: left-click summons the notebook from anywhere,
// right-click gets a small menu. Wired manually — setContextMenu() would
// swallow the left click on macOS.
let tray = null;

function showWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    createWindow(); // shows itself on ready-to-show, session restored
  }
}

// Tray click toggles the window: hide it if it's showing, summon it if not
// (recreating from the saved session if it was closed).
function toggleWindow() {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    showWindow();
  }
}

// New Note from Clipboard — File menu and the menu bar icon's right-click menu.
// The clipboard is only readable from the main process, so the text is read
// here and handed to the renderer, which turns it into a fresh notebook tab.
function newNoteFromClipboard() {
  const text = clipboard.readText();
  withWindow((w) => { w.show(); w.webContents.send('menu:newTabWithText', text); });
}

// Built on every open rather than once at startup: the tabs under "Add to"
// are the tabs you have open now, and a menu still listing the ones from
// launch would be worse than no menu at all.
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Open Buffer', click: () => showWindow() },
    { label: 'Add to', submenu: addToItems() },
    {
      label: 'New Notebook Tab',
      click: () => withWindow((w) => { w.show(); w.webContents.send('menu:newTab'); }),
    },
    { label: 'New Note from Clipboard', click: newNoteFromClipboard },
    { type: 'separator' },
    { label: 'Quit Buffer', role: 'quit' },
  ]);
}

function createTray() {
  tray = new Tray(path.join(__dirname, 'assets', 'trayTemplate.png'));
  tray.setToolTip('Buffer');
  tray.on('click', () => toggleWindow());
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()));
}

// ---- Quick capture: the tray's "Add to" ------------------------------------
//
// A thought arrives while you are in something else. The window may be hidden,
// on another Space or behind a full-screen app — and the cost of getting back
// to the notebook is exactly why the thought never gets written down. So: the
// menu bar, a tab, a box, and it's at the end of the note.
//
// Its own small window rather than the main one, because summoning the whole
// notebook to write one line is the thing this exists to avoid. It floats over
// full-screen apps, follows you across Spaces and closes when you look away.
const QUICK_W = 460;
const QUICK_H = 236;
let quickWin = null;
// { kind: 'scratch'|'file'|'new', id?, path?, name } — 'new' is a tab that
// doesn't exist yet, and is only created if you actually save something into
// it. Opening it and changing your mind leaves nothing behind.
let quickTarget = null;

// tab key → what you typed and didn't save. Every way out of the panel is a
// close, so without this, Escape and a stray click elsewhere would both cost
// you the text. Memory only: a draft is something you are in the middle of,
// not something to find on disk next week.
const quickDrafts = new Map();

function quickKey(t) {
  if (!t || t.kind === 'new') return 'new:';
  return t.kind === 'file' ? `f:${t.path}` : `nb:${t.id}`;
}

// The tabs you have open, read from the session the renderer keeps written —
// which means this works identically whether the window is up, hidden, or
// closed altogether. The closed case is the whole point of the feature.
function openTabTargets() {
  const out = [];
  for (const t of readSession().tabs) {
    if (t.kind === 'scratch' && NOTEBOOK_ID_RE.test(String(t.id))) {
      out.push({ kind: 'scratch', id: String(t.id), name: String(t.name || 'Notebook') });
    } else if (t.kind === 'file' && typeof t.path === 'string' && t.path) {
      out.push({ kind: 'file', path: t.path, name: path.basename(t.path) });
    }
  }
  return out;
}

const TRAY_TAB_MAX = 20;

function addToItems() {
  const targets = openTabTargets();
  const items = targets.slice(0, TRAY_TAB_MAX).map((t) => ({
    label: t.name.length > 44 ? `${t.name.slice(0, 43)}…` : t.name,
    click: () => openQuickPanel(t),
  }));
  // A menu is not the tab bar, so there is a limit — but a limit that trimmed
  // silently would be this list lying about how many tabs you have.
  const rest = targets.length - items.length;
  if (rest > 0) {
    items.push({ type: 'separator' });
    items.push({ label: `${rest} more — open Buffer to reach them`, enabled: false });
  }
  if (items.length) items.push({ type: 'separator' });
  items.push({ label: 'New Note…', click: () => openQuickPanel({ kind: 'new', name: 'a new note' }) });
  return items;
}

function quickPayload() {
  const t = quickTarget || { kind: 'new', name: 'a new note' };
  const key = quickKey(t);
  // The key travels with the payload so the panel can hand back what it was
  // holding, labelled, if it gets re-pointed at a different tab.
  // `sticky` turns off close-on-blur. Only smoke tests ask for it: they drive
  // the panel from outside, where focus is never reliably ours, and a panel
  // that vanishes on a stray blur can't be tested at all.
  return {
    key,
    name: t.name,
    theme: cssTheme(),
    draft: quickDrafts.get(key) || '',
    sticky: !!process.env.ALCONOTES_TEST_HOOKS,
  };
}

function stashQuickDraft(key, text) {
  if (!key) return;
  const body = String(text || '');
  if (body.trim()) quickDrafts.set(key, body);
  else quickDrafts.delete(key);
}

// Under the tray icon, clamped into the display it sits on. Falls back to the
// top-right of whichever screen the cursor is on if the tray can't say where
// it is — which it can't when the menu bar is full and macOS has hidden it.
function quickBounds() {
  const b = tray ? tray.getBounds() : null;
  const anchored = !!(b && b.width);
  const disp = screen.getDisplayNearestPoint(
    anchored ? { x: b.x, y: b.y } : screen.getCursorScreenPoint());
  const wa = disp.workArea;
  let x = anchored ? Math.round(b.x + b.width / 2 - QUICK_W / 2) : wa.x + wa.width - QUICK_W - 20;
  let y = anchored ? Math.round(b.y + b.height + 6) : wa.y + 20;
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - QUICK_W - 8));
  y = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - QUICK_H - 8));
  return { x, y };
}

function openQuickPanel(target) {
  // Re-pointing an already-open panel at another tab. It stashes what it was
  // holding on the way (quick:stash, sent from paint) — without that, picking
  // a second tab from the tray would quietly drop the half-written sentence
  // you had for the first.
  if (quickWin && !quickWin.isDestroyed()) {
    quickTarget = target;
    quickWin.webContents.send('quick:target', quickPayload());
    quickWin.show();
    quickWin.focus();
    return quickWin;
  }
  quickTarget = target;
  const { x, y } = quickBounds();
  quickWin = new BrowserWindow({
    x, y, width: QUICK_W, height: QUICK_H,
    frame: false, transparent: true, resizable: false, movable: true,
    show: false, skipTaskbar: true, alwaysOnTop: true, fullscreenable: false,
    minimizable: false, maximizable: false, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'quick-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Capturing from the menu bar means you are somewhere else at the time —
  // often something full screen. A panel that made you leave it first would be
  // no better than opening the window.
  quickWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  quickWin.loadFile(path.join(__dirname, 'quick.html'));
  quickWin.on('closed', () => { quickWin = null; quickTarget = null; });
  return quickWin;
}

function closeQuickPanel() {
  if (quickWin && !quickWin.isDestroyed()) quickWin.close();
}

// A capture is a paragraph at the end of the note, with a blank line before it
// so it doesn't glue itself onto whatever sentence was already there.
function appendText(existing, body) {
  const sep = existing ? (existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n') : '';
  return existing + sep + body.replace(/\s+$/, '') + '\n';
}

function nextNotebookName(session) {
  const names = new Set(session.tabs.filter((t) => t.kind === 'scratch').map((t) => t.name));
  if (!names.has('Notebook')) return 'Notebook';
  let n = 2;
  while (names.has(`Notebook ${n}`)) n++;
  return `Notebook ${n}`;
}

// Writing straight to disk — only ever used when there is no window that could
// be holding unsaved keystrokes for the same tab. See quick:save.
function appendToTargetFile(target, body) {
  try {
    if (target.kind === 'file') {
      const existing = readTextSafe(target.path);
      if (existing === null) return { ok: false, error: 'That file is gone.' };
      fs.writeFileSync(target.path, appendText(existing, body), 'utf-8');
      return { ok: true, name: target.name };
    }
    if (target.kind === 'scratch') {
      const existing = readTextSafe(notebookPath(target.id));
      if (existing === null) return { ok: false, error: 'That tab is gone.' };
      writeNotebook(target.id, appendText(existing, body));
      return { ok: true, name: target.name };
    }
    // A new note, with the window closed. The tab has to go into the session
    // too, or the note exists on disk with nothing that ever opens it.
    const session = readSession();
    const id = `nb-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const name = nextNotebookName(session);
    writeNotebook(id, appendText('', body));
    session.tabs.push({ kind: 'scratch', id, name });
    writeSession(session);
    return { ok: true, name, id };
  } catch (err) {
    console.error('quick capture write failed:', err);
    return { ok: false, error: 'Could not write the note.' };
  }
}

// Ask the renderer to do the appending, and wait to hear that it did.
//
// It has to be the renderer whenever the window is alive, because the tab may
// be sitting in the editor with keystrokes that haven't autosaved yet —
// writing the file from here would be overwritten by the renderer's next save
// and the capture would vanish half a second after appearing to work.
//
// No timeout fallback to writing the file ourselves: if the answer is late we
// cannot know whether it also arrived, and a duplicated paragraph is a worse
// bug than a save that admits it failed. Saying so leaves the text in the box.
let quickSeq = 0;

function askRendererToAppend(target, text) {
  return new Promise((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed()) return resolve(null);
    const token = `q${++quickSeq}`;
    const done = (_e, res) => {
      if (!res || res.token !== token) return;
      clearTimeout(timer);
      ipcMain.off('quick:ack', done);
      resolve(res);
    };
    const timer = setTimeout(() => {
      ipcMain.off('quick:ack', done);
      resolve({ ok: false, error: 'Buffer didn’t answer — try again.' });
    }, 2000);
    ipcMain.on('quick:ack', done);
    mainWindow.webContents.send('quick:append', { token, target, text });
  });
}

ipcMain.handle('quick:init', () => quickPayload());

// Asked for once, on boot, before the first paint the user sees.
ipcMain.handle('theme:get', () => cssTheme());

ipcMain.on('quick:ready', () => {
  if (!quickWin || quickWin.isDestroyed()) return;
  // Bring the app forward first. A window shown by an app that isn't frontmost
  // is visible but not key: it comes up with no caret, the first thing you type
  // goes to whatever you were in, and its own blur handler closes it.
  if (app.focus) app.focus({ steal: true });
  quickWin.show();
  quickWin.focus();
});

ipcMain.on('quick:stash', (_e, { key, text } = {}) => stashQuickDraft(key, text));

ipcMain.on('quick:close', (_e, draft) => {
  if (quickTarget) stashQuickDraft(quickKey(quickTarget), draft);
  closeQuickPanel();
});

ipcMain.handle('quick:save', async (_e, text) => {
  const t = quickTarget;
  if (!t) return { ok: false, error: 'Nothing to save to.' };
  const body = String(text || '');
  if (!body.trim()) return { ok: false, error: 'Nothing to save.' };
  const viaRenderer = await askRendererToAppend(t, body);
  const res = viaRenderer === null ? appendToTargetFile(t, body) : viaRenderer;
  if (!res.ok) return { ok: false, error: res.error || 'Could not save — try again.' };
  quickDrafts.delete(quickKey(t));
  // A new note is only new once; a second capture goes into the tab the first
  // one created rather than starting another.
  if (t.kind === 'new' && res.id) quickTarget = { kind: 'scratch', id: res.id, name: res.name };
  return { ok: true, name: res.name };
});

// Open files as tabs (menu Open…, recent documents, macOS "Open With").
function sendOpenFiles(paths) {
  const files = [];
  for (const p of paths) {
    const content = readTextSafe(p);
    if (content === null) {
      dialog.showMessageBox(mainWindow || undefined, {
        type: 'error',
        message: 'Could not open file',
        detail: p,
      });
      continue;
    }
    app.addRecentDocument(p);
    files.push({ path: p, name: path.basename(p), content });
  }
  if (!files.length) return;
  const win = withWindow((w) => w.webContents.send('tab:openFiles', files));
  win.show();
  win.focus();
}

function promptOpen(defaultPath) {
  const result = dialog.showOpenDialogSync(mainWindow || undefined, {
    properties: ['openFile', 'multiSelections'],
    defaultPath,
    filters: [
      { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'text', 'txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (result) sendOpenFiles(result);
}

function promptOpenObsidian() {
  const obsidianDir = path.join(
    app.getPath('home'),
    'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents',
  );
  promptOpen(obsidianDir);
}

const OBSIDIAN_DIR = path.join(
  app.getPath('home'),
  'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents',
);
const hasObsidianVault = fs.existsSync(OBSIDIAN_DIR);

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (appReady) sendOpenFiles([filePath]);
  else pendingOpenFiles.push(filePath);
});

// ---- IPC: session + notebook persistence ----

ipcMain.handle('session:load', () => {
  const session = readSession();
  const tabs = [];
  for (const t of session.tabs) {
    if (t.kind === 'scratch' && NOTEBOOK_ID_RE.test(String(t.id))) {
      tabs.push({
        kind: 'scratch',
        id: t.id,
        name: String(t.name || 'Notebook'),
        content: readTextSafe(notebookPath(t.id)) || '',
      });
    } else if (t.kind === 'file' && typeof t.path === 'string') {
      const content = readTextSafe(t.path);
      // Files that vanished from disk are silently dropped from the session.
      if (content !== null) {
        tabs.push({ kind: 'file', path: t.path, name: path.basename(t.path), content });
      }
    }
  }
  if (!tabs.length) {
    writeNotebook('nb-1', '');
    tabs.push({ kind: 'scratch', id: 'nb-1', name: 'Notebook', content: '' });
  }
  const active = Math.min(Math.max(session.active | 0, 0), tabs.length - 1);
  return { tabs, active };
});

ipcMain.on('session:save', (_event, state) => {
  if (!state || !Array.isArray(state.tabs)) return;
  const tabs = state.tabs
    .map((t) => (t.kind === 'scratch'
      ? { kind: 'scratch', id: String(t.id), name: String(t.name || 'Notebook') }
      : { kind: 'file', path: String(t.path || '') }))
    .filter((t) => (t.kind === 'scratch' ? NOTEBOOK_ID_RE.test(t.id) : t.path.length > 0));
  if (!tabs.length) return;
  writeSession({ tabs, active: Math.min(Math.max(state.active | 0, 0), tabs.length - 1) });
});

ipcMain.on('notebook:save', (_event, { id, content }) => writeNotebook(String(id), String(content ?? '')));
ipcMain.on('notebook:delete', (_event, { id }) => deleteNotebook(String(id)));

// ---- IPC: sidecar image assets ----

ipcMain.handle('image:save', (_event, { tab, bytes, ext } = {}) => saveImageAsset(tab, bytes, ext));

// ---- IPC: PDF export ----
// The renderer hands us a fully self-contained HTML document (styles inlined,
// images already rewritten to asset:// URLs). It's rendered in a hidden
// window and printed to PDF. An explicit `path` skips the save dialog (tests).
ipcMain.handle('export:pdf', async (event, { html, defaultName, path: explicitPath } = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  let target = typeof explicitPath === 'string' && explicitPath ? explicitPath : null;
  if (!target) {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: defaultName || 'Untitled.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    target = filePath;
  }
  const tmpHtml = path.join(app.getPath('temp'), `buffer-export-${crypto.randomBytes(6).toString('hex')}.html`);
  let worker = null;
  try {
    fs.writeFileSync(tmpHtml, String(html ?? ''), 'utf-8');
    worker = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    await worker.loadFile(tmpHtml);
    // Wait for asset:// images to finish loading before printing.
    await worker.webContents.executeJavaScript(
      'Promise.all(Array.from(document.images, (i) => i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))',
      true
    );
    const data = await worker.webContents.printToPDF({
      printBackground: true,
      pageSize: 'Letter',
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
    });
    fs.writeFileSync(target, data);
    return { ok: true, path: target };
  } catch (err) {
    console.error('pdf export failed:', err);
    if (win) {
      dialog.showMessageBox(win, {
        type: 'error',
        message: 'Could not export PDF',
        detail: String((err && err.message) || err),
      });
    }
    return { ok: false, error: String((err && err.message) || err) };
  } finally {
    if (worker && !worker.isDestroyed()) worker.destroy();
    try { fs.unlinkSync(tmpHtml); } catch {}
  }
});
ipcMain.handle('image:baseDir', (_event, tab) => baseDirFor(tab));

// ---- IPC: file save + dialogs ----

function writeUserFile(win, target, content) {
  try {
    fs.writeFileSync(target, String(content ?? ''), 'utf-8');
    app.addRecentDocument(target);
    return { canceled: false, path: target, name: path.basename(target) };
  } catch (err) {
    if (win) {
      dialog.showMessageBox(win, {
        type: 'error',
        message: 'Could not save file',
        detail: String(err.message || err),
      });
    }
    return { canceled: true, error: String(err.message || err) };
  }
}

ipcMain.handle('file:save', async (event, { path: target, content, defaultName } = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!target) {
    target = dialog.showSaveDialogSync(win, {
      defaultPath: String(defaultName || 'Notes.md'),
      filters: MD_FILTERS,
    });
    if (!target) return { canceled: true };
  }
  return writeUserFile(win, target, content);
});

// Renaming a file tab renames the file. The alternative — letting the tab carry
// a nickname the filesystem knows nothing about — would forget it the moment the
// file was reopened, so the tab would be lying about what you are editing.
ipcMain.handle('file:rename', async (_event, { path: target, name } = {}) => {
  const from = String(target || '');
  let base = String(name || '').trim();
  if (!from || !base) return { ok: false, error: 'That name is empty.' };
  // A name is a name, not a path: a slash here would silently move the file
  // somewhere else, and a leading dot would hide it.
  if (/[/\\]/.test(base) || base.startsWith('.')) {
    return { ok: false, error: 'A file name can’t contain “/” or start with a dot.' };
  }
  const ext = path.extname(from);
  // Typing "Groceries" over "notes.md" means the name, not the extension —
  // dropping .md would take the file out of Markdown's hands entirely.
  if (ext && !path.extname(base)) base += ext;
  const to = path.join(path.dirname(from), base);
  if (to === from) return { ok: true, path: from, name: path.basename(from) };
  try {
    if (!fs.existsSync(from)) return { ok: false, error: 'That file is gone.' };
    // fs.renameSync would overwrite it without a word.
    if (fs.existsSync(to)) return { ok: false, error: `“${base}” already exists in that folder.` };
    fs.renameSync(from, to);
    return { ok: true, path: to, name: base };
  } catch (err) {
    console.error('rename failed:', err);
    return { ok: false, error: String(err.message || err) };
  }
});

// The tab bar's right-click menu. Built here rather than drawn in the page so
// it is the same menu as every other menu in the app — the renderer suppresses
// its own context menu and asks for this one instead.
ipcMain.on('tab:menu', (event, { index, kind, name } = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !Number.isInteger(index)) return;
  const send = (action) => event.sender.send('tab:menuAction', { index, action });
  Menu.buildFromTemplate([
    { label: kind === 'file' ? 'Rename File…' : 'Rename…', click: () => send('rename') },
    ...(kind === 'file'
      ? [{ label: 'Reveal in Finder', click: () => send('reveal') }]
      : []),
    { type: 'separator' },
    { label: `Close “${String(name || 'Tab').slice(0, 30)}”`, click: () => send('close') },
  ]).popup({ window: win });
});

ipcMain.on('file:reveal', (_event, filePath) => {
  if (filePath) shell.showItemInFolder(String(filePath));
});

ipcMain.handle('file:saveAs', async (event, { content, defaultName } = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const target = dialog.showSaveDialogSync(win, {
    defaultPath: String(defaultName || 'Notes.md'),
    filters: MD_FILTERS,
  });
  if (!target) return { canceled: true };
  return writeUserFile(win, target, content);
});

ipcMain.handle('dialog:confirm', async (event, opts = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const buttons = (Array.isArray(opts.buttons) ? opts.buttons : ['OK', 'Cancel'])
    .slice(0, 4)
    .map(String);
  return dialog.showMessageBoxSync(win, {
    type: 'warning',
    message: String(opts.message || ''),
    detail: opts.detail ? String(opts.detail) : undefined,
    buttons,
    defaultId: Number.isInteger(opts.defaultId) ? opts.defaultId : 0,
    cancelId: Number.isInteger(opts.cancelId) ? opts.cancelId : buttons.length - 1,
  });
});

// Renderer reports window-level state: title bar + which FILE tabs are dirty.
ipcMain.on('doc:state', (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !payload) return;
  const dirtyFiles = Array.isArray(payload.dirtyFiles) ? payload.dirtyFiles.map(String) : [];
  win.__dirtyFiles = dirtyFiles;
  win.setDocumentEdited(dirtyFiles.length > 0);
  win.setRepresentedFilename(typeof payload.filePath === 'string' ? payload.filePath : '');
  win.setTitle(String(payload.title || 'Buffer'));
  const menu = Menu.getApplicationMenu();
  const modeItem = menu && menu.getMenuItemById(`view-${payload.viewMode}`);
  if (modeItem) modeItem.checked = true;
});

// Renderer asks main to finish closing (after save-all triggered by close).
ipcMain.on('window:close', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    win.__forceClose = true;
    win.close();
  }
});

// ---- Menu ----

function sendToFocused(channel, payload) {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  if (win) win.webContents.send(channel, payload);
}

function buildMenu() {
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => withWindow((w) => w.webContents.send('menu:newTab')) },
        { label: 'New Note from Clipboard', click: newNoteFromClipboard },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => promptOpen() },
        ...(hasObsidianVault
          ? [{ label: 'Open from Obsidian…', click: () => promptOpenObsidian() }]
          : []),
        {
          role: 'recentDocuments',
          submenu: [{ label: 'Clear Menu', role: 'clearRecentDocuments' }],
        },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendToFocused('menu:save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendToFocused('menu:saveAs') },
        { label: 'Export as PDF…', accelerator: 'CmdOrCtrl+Alt+P', click: () => sendToFocused('menu:exportPdf') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => sendToFocused('menu:closeTab') },
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', role: 'close' },
        { type: 'separator' },
        {
          label: 'Open Backups Folder',
          click: () => {
            try { fs.mkdirSync(BACKUPS_DIR, { recursive: true }); } catch {}
            shell.openPath(BACKUPS_DIR);
          },
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => sendToFocused('menu:find') },
        { label: 'Replace…', accelerator: 'CmdOrCtrl+Alt+F', click: () => sendToFocused('menu:replace') },
      ],
    },
    {
      label: 'Format',
      submenu: [
        { label: 'Bold', accelerator: 'CmdOrCtrl+B', click: () => sendToFocused('menu:format', 'bold') },
        { label: 'Italic', accelerator: 'CmdOrCtrl+I', click: () => sendToFocused('menu:format', 'italic') },
        { label: 'Inline Code', accelerator: 'CmdOrCtrl+K', click: () => sendToFocused('menu:format', 'code') },
        { label: 'Highlight', accelerator: 'CmdOrCtrl+Shift+H', click: () => sendToFocused('menu:format', 'mark') },
        { label: 'Link', accelerator: 'CmdOrCtrl+Shift+K', click: () => sendToFocused('menu:format', 'link') },
        { label: 'Image', accelerator: 'CmdOrCtrl+Shift+I', click: () => sendToFocused('menu:format', 'image') },
        { label: 'Table…', accelerator: 'CmdOrCtrl+Shift+T', click: () => sendToFocused('menu:format', 'table') },
        { type: 'separator' },
        { label: 'Heading 1', accelerator: 'CmdOrCtrl+Alt+1', click: () => sendToFocused('menu:format', 'h1') },
        { label: 'Heading 2', accelerator: 'CmdOrCtrl+Alt+2', click: () => sendToFocused('menu:format', 'h2') },
        { label: 'Heading 3', accelerator: 'CmdOrCtrl+Alt+3', click: () => sendToFocused('menu:format', 'h3') },
        { type: 'separator' },
        { label: 'Bulleted List', accelerator: 'CmdOrCtrl+Shift+8', click: () => sendToFocused('menu:format', 'ul') },
        { label: 'Numbered List', accelerator: 'CmdOrCtrl+Shift+7', click: () => sendToFocused('menu:format', 'ol') },
        { label: 'Checkbox', accelerator: 'CmdOrCtrl+Shift+X', click: () => sendToFocused('menu:format', 'task') },
        { label: 'Blockquote', accelerator: 'CmdOrCtrl+Shift+.', click: () => sendToFocused('menu:format', 'quote') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Outline', accelerator: 'CmdOrCtrl+Shift+O', click: () => sendToFocused('menu:toggleOutline') },
        { label: 'Toggle Preview', accelerator: 'CmdOrCtrl+Shift+P', click: () => sendToFocused('menu:togglePreview') },
        { id: 'view-editor', label: 'Editor Only', type: 'radio', checked: true, accelerator: 'CmdOrCtrl+Shift+E', click: () => sendToFocused('menu:viewMode', 'editor') },
        { id: 'view-split', label: 'Split View', type: 'radio', accelerator: 'CmdOrCtrl+Shift+D', click: () => sendToFocused('menu:viewMode', 'split') },
        { id: 'view-preview', label: 'Preview Only', type: 'radio', accelerator: 'CmdOrCtrl+Shift+R', click: () => sendToFocused('menu:viewMode', 'preview') },
        { type: 'separator' },
        {
          label: 'Appearance',
          submenu: [
            { label: 'System', type: 'radio', checked: themePref === 'system', click: () => setTheme('system') },
            { label: 'Light', type: 'radio', checked: themePref === 'light', click: () => setTheme('light') },
            { label: 'Dark', type: 'radio', checked: themePref === 'dark', click: () => setTheme('dark') },
            { type: 'separator' },
            // Below the line because these aren't further shades of the same
            // thing — they repaint the app rather than picking a side of the
            // light line. The two of them are one notebook and its opposite.
            { label: 'Paper', type: 'radio', checked: themePref === 'paper', click: () => setTheme('paper') },
            { label: 'Slate', type: 'radio', checked: themePref === 'slate', click: () => setTheme('slate') },
          ],
        },
        { type: 'separator' },
        { label: 'Toggle Line Numbers', click: () => sendToFocused('menu:toggleLineNumbers') },
        { label: 'Toggle Line Wrap', click: () => sendToFocused('menu:toggleLineWrap') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        {
          id: 'always-on-top',
          label: 'Always on Top',
          type: 'checkbox',
          accelerator: 'CmdOrCtrl+Alt+T',
          checked: alwaysOnTop,
          click: (item) => setAlwaysOnTop(item.checked),
        },
        { type: 'separator' },
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }]),
      ],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Buffer on GitHub',
          click: () => shell.openExternal('https://github.com/ricardoalcocer/alconotes'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// The native About panel (Buffer > About Buffer) reports the real version.
app.setAboutPanelOptions({
  applicationName: 'Buffer',
  applicationVersion: app.getVersion(),
  copyright: '© Ricardo Alcocer · MIT · alco.mit-license.org',
  credits: 'Built with ☕ and Markdown during a roadtrip through Park City, Bryce Canyon, Lone Rock and Mesa Verde.',
});

app.whenReady().then(() => {
  appReady = true;

  // Serve sidecar images to the preview. The renderer encodes an absolute path
  // as `asset://local/<encoded-abs-path>`; we only ever serve files that live
  // inside a `.assets/` folder, so a renderer bug can't turn this into an
  // arbitrary-file reader.
  protocol.handle('asset', async (request) => {
    try {
      const abs = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
      const normalized = abs.split(path.sep).join('/');
      if (!/\.assets\/[^/]+$/.test(normalized)) {
        return new Response('forbidden', { status: 403 });
      }
      const data = await fs.promises.readFile(abs);
      const ext = path.extname(abs).slice(1).toLowerCase();
      return new Response(data, { headers: { 'content-type': IMAGE_MIME[ext] || 'application/octet-stream' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });

  // Snapshot the notebook data before the renderer gets a chance to touch
  // it, then again every hour while the app is running.
  backupNow();
  setInterval(backupNow, BACKUP_INTERVAL_MS);

  // Through the map, not straight across: nativeTheme only knows the three it
  // owns, and hands it a theme of ours it would throw before a window exists.
  nativeTheme.themeSource = NATIVE_SOURCE[themePref] || themePref;
  buildMenu();
  createTray();
  if (process.env.ALCONOTES_TEST_HOOKS) {
    app.__tray = tray;
    app.__showWindow = showWindow;
    app.__buildTrayMenu = buildTrayMenu;
    app.__setTheme = setTheme;
    app.__openQuickPanel = openQuickPanel;
  }
  createWindow();
  if (pendingOpenFiles.length) {
    sendOpenFiles(pendingOpenFiles.splice(0));
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
