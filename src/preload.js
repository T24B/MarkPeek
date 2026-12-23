const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('markpeek', {
  openDialog: () => ipcRenderer.invoke('file:open-dialog'),
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  saveFile: (payload) => ipcRenderer.invoke('file:save', payload),
  confirmUnsaved: () => ipcRenderer.invoke('dialog:unsaved'),
  reportState: (state) => ipcRenderer.send('state:update', state),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onMenuOpen: (cb) => ipcRenderer.on('menu:open', () => cb()),
  onMenuSave: (cb) => ipcRenderer.on('menu:save', () => cb()),
  onRequestContent: (cb) => ipcRenderer.on('app:get-content', () => cb()),
  sendContent: (content) => ipcRenderer.send('app:content', content),
  isSmoke: process.argv.includes('--smoke-test'),
});
