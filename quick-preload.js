'use strict';

// Preload for the quick-capture panel — its own, and deliberately tiny.
//
// The main window's preload is the whole app's API: the session, notebook
// writes, file save dialogs, PDF export. None of that belongs behind a text
// box that opens from the menu bar, so this panel gets five calls and no more.
// A window that can only do one thing should only be able to do one thing.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quick', {
  // { key, name, draft } — which tab this panel is pointed at
  init: () => ipcRenderer.invoke('quick:init'),
  // painted and ready; the main process shows the window on this
  ready: () => ipcRenderer.send('quick:ready'),
  // → { ok, name } or { ok: false, error }
  save: (text) => ipcRenderer.invoke('quick:save', text),
  // hands the unsaved text back to be kept as a draft, then goes away
  close: (draft) => ipcRenderer.send('quick:close', draft),
  // the same, without going away: the panel was re-pointed at another tab
  stash: (key, text) => ipcRenderer.send('quick:stash', { key, text }),
  // re-pointed at another tab while open
  onTarget: (fn) => ipcRenderer.on('quick:target', (_e, t) => fn(t)),
  // the app's theme changed under it — a panel left on the old one would look
  // like a window from another program
  onTheme: (fn) => ipcRenderer.on('theme:changed', (_e, t) => fn(t)),
});
