// Bridge between the page and the desktop app. The page sees it as window.api.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  version: ipcRenderer.sendSync('version'),
  load: () => ipcRenderer.sendSync('load'),
  save: (json) => ipcRenderer.send('save', json),
  snapshot: (label) => ipcRenderer.invoke('snapshot', label),

  assetUpload: (name, type, buf) => ipcRenderer.invoke('asset-upload', name, type, buf),
  assetDelete: (id) => ipcRenderer.invoke('asset-delete', id),
  assetOpen: (id) => ipcRenderer.invoke('asset-open', id),
  assetSaveAs: (id, name) => ipcRenderer.invoke('asset-saveas', id, name),

  saveFile: (name, buf) => ipcRenderer.invoke('save-file', name, buf),
  savePdf: (name) => ipcRenderer.invoke('save-pdf', name),
  print: () => ipcRenderer.invoke('print'),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  readInspection: (buf) => ipcRenderer.invoke('read-inspection', buf),
});
