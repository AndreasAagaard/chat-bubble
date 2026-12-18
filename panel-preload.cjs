// The only things the panel frame page can ask of its window.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  onAnim: fn => ipcRenderer.on('anim', (_e, a) => fn(a)),
});
