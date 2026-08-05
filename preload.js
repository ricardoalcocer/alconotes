'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Channels the renderer is allowed to listen on.
const incoming = [
  'tab:openFiles',
  'window:saveAllAndClose',
  'menu:newTab',
  'menu:newTabWithText',
  'menu:closeTab',
  'menu:save',
  'menu:saveAs',
  'menu:find',
  'menu:replace',
  'menu:format',
  'menu:togglePreview',
  'menu:viewMode',
  'menu:toggleLineNumbers',
  'menu:toggleLineWrap',
  'menu:exportPdf',
  'menu:toggleOutline',
  'quick:append',
  'tab:menuAction',
  'theme:changed',
];

contextBridge.exposeInMainWorld('api', {
  sessionLoad: () => ipcRenderer.invoke('session:load'),
  sessionSave: (state) => ipcRenderer.send('session:save', state),
  notebookSave: (id, content) => ipcRenderer.send('notebook:save', { id, content }),
  notebookDelete: (id) => ipcRenderer.send('notebook:delete', { id }),
  imageSave: (payload) => ipcRenderer.invoke('image:save', payload),
  imageBaseDir: (tab) => ipcRenderer.invoke('image:baseDir', tab),
  save: (payload) => ipcRenderer.invoke('file:save', payload),
  saveAs: (payload) => ipcRenderer.invoke('file:saveAs', payload),
  rename: (payload) => ipcRenderer.invoke('file:rename', payload),
  reveal: (filePath) => ipcRenderer.send('file:reveal', filePath),
  tabMenu: (payload) => ipcRenderer.send('tab:menu', payload),
  themeGet: () => ipcRenderer.invoke('theme:get'),
  exportPdf: (payload) => ipcRenderer.invoke('export:pdf', payload),
  confirm: (opts) => ipcRenderer.invoke('dialog:confirm', opts),
  setDocState: (state) => ipcRenderer.send('doc:state', state),
  // The quick-capture panel is waiting on this: { token, ok, name, id? }
  quickAck: (res) => ipcRenderer.send('quick:ack', res),
  requestClose: () => ipcRenderer.send('window:close'),
  on: (channel, handler) => {
    if (!incoming.includes(channel)) return;
    ipcRenderer.on(channel, (_event, payload) => handler(payload));
  },
});
