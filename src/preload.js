const { contextBridge, ipcRenderer, webUtils } = require('electron');

let installProgressCb = null;
let pullProgressCb = null;

ipcRenderer.on('ollama:install-progress', (_e, d) => {
  if (installProgressCb) installProgressCb(d);
});
ipcRenderer.on('ollama:pull-progress', (_e, d) => {
  if (pullProgressCb) pullProgressCb(d);
});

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

  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  checkTranslator: () => ipcRenderer.invoke('translate:check'),
  listModels: (opts) => ipcRenderer.invoke('translate:list-models', opts),
  translateStart: (payload) => ipcRenderer.invoke('translate:start', payload),
  translateStop: (id) => ipcRenderer.send('translate:stop', id),
  onTranslateChunk: (cb) => ipcRenderer.on('translate:chunk', (_e, d) => cb(d)),
  onTranslateDone: (cb) => ipcRenderer.on('translate:done', (_e, d) => cb(d)),
  pullModel: (model) => ipcRenderer.invoke('ollama:pull', { model }),
  cancelPull: () => ipcRenderer.send('ollama:pull-cancel'),
  onPullProgress: (cb) => {
    pullProgressCb = cb;
  },
  offPullProgress: () => {
    pullProgressCb = null;
  },
  installOllama: () => ipcRenderer.invoke('ollama:install'),
  cancelInstall: () => ipcRenderer.send('ollama:install-cancel'),
  onInstallProgress: (cb) => {
    installProgressCb = cb;
  },
  offInstallProgress: () => {
    installProgressCb = null;
  },
});
