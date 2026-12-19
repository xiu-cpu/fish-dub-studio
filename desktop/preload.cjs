// FishDub Studio — Electron Preload Bridge (Context Isolated)

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fishDubDesktop', {
  getBootstrap: () => ipcRenderer.invoke('fishdub:bootstrap'),
  saveApiKey: (apiKey) => ipcRenderer.invoke('fishdub:save-key', apiKey),
  chooseOutputDir: () => ipcRenderer.invoke('fishdub:choose-dir'),
  openOutputDir: (projectName) => ipcRenderer.invoke('fishdub:open-dir', projectName),
  synthesize: (args) => ipcRenderer.invoke('fishdub:synthesize', args),
  saveMergedFile: (args) => ipcRenderer.invoke('fishdub:save-merged', args),
  setTheme: (theme) => ipcRenderer.invoke('fishdub:set-theme', theme),
});
