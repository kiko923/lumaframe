const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  const reply = await ipcRenderer.invoke(channel, ...args);
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

contextBridge.exposeInMainWorld('studio', {
  load: () => invoke('settings:get'),
  checkForUpdate: () => invoke('updates:check'),
  downloadUpdate: () => invoke('updates:download'),
  revealKey: () => invoke('settings:reveal-key'),
  listModels: () => invoke('models:list'),
  save: draft => invoke('settings:save', draft),
  connect: (endpoint, key) => invoke('settings:connect', endpoint, key),
  listHistory: () => invoke('history:list'),
  deleteHistory: ids => invoke('history:delete', ids),
  chooseFolder: folder => invoke('dialog:folder', folder),
  chooseReferences: () => invoke('dialog:reference'),
  removeReference: id => invoke('references:remove', id),
  moveReference: (sourceId, targetId) => invoke('references:move', sourceId, targetId),
  openFolder: folder => invoke('files:folder', folder),
  revealImage: id => invoke('files:reveal', id),
  copyImage: (id, png) => invoke('files:copy', id, png),
  start: (draft, referenceIds) => invoke('batch:start', draft, referenceIds),
  stop: () => invoke('batch:stop'),
  onBatch: callback => {
    const listener = (_event, entry) => callback(entry);
    ipcRenderer.on('batch:event', listener);
    return () => ipcRenderer.removeListener('batch:event', listener);
  },
});
