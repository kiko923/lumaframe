const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  const reply = await ipcRenderer.invoke(channel, ...args);
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

contextBridge.exposeInMainWorld('studio', {
  load: () => invoke('settings:get'),
  revealKey: () => invoke('settings:reveal-key'),
  listModels: () => invoke('models:list'),
  save: (draft, key) => invoke('settings:save', draft, key),
  importLegacy: () => invoke('settings:import'),
  chooseFolder: folder => invoke('dialog:folder', folder),
  chooseReference: () => invoke('dialog:reference'),
  openFolder: folder => invoke('files:folder', folder),
  revealImage: id => invoke('files:reveal', id),
  start: (draft, referenceId) => invoke('batch:start', draft, referenceId),
  stop: () => invoke('batch:stop'),
  onBatch: callback => {
    const listener = (_event, entry) => callback(entry);
    ipcRenderer.on('batch:event', listener);
    return () => ipcRenderer.removeListener('batch:event', listener);
  },
});
