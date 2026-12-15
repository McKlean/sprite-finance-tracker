const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('sft', {
  call: (method, ...args) => ipcRenderer.invoke('sft', method, ...args),
  on: callback => ipcRenderer.on('sft:event', (_event, message) => callback(message))
});
