// The only things the bubble page can ask of its window.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  interactive: on => ipcRenderer.send('interactive', !!on),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragMove: () => ipcRenderer.send('drag-move'),
  dragEnd: () => ipcRenderer.send('drag-end'),
  click: () => ipcRenderer.send('click'),
  dblclick: () => ipcRenderer.send('dblclick'),
  menu: () => ipcRenderer.send('menu'),
  onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
  onPet: fn => ipcRenderer.on('pet', (_e, p) => fn(p)),
  onLook: fn => ipcRenderer.on('look', (_e, l) => fn(l)),
  onBadge: fn => ipcRenderer.on('badge', (_e, n) => fn(n)),
});
