const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: (method, args) => ipcRenderer.invoke('api', method, args),
  onUpdate: (cb) => ipcRenderer.on('update-status', (_e, st) => cb(st)),
});
