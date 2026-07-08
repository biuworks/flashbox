'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flashbox', {
  getFlashStatus: () => ipcRenderer.invoke('flash:status'),
  listGames: () => ipcRenderer.invoke('games:list'),
  listRunningGames: () => ipcRenderer.invoke('games:running'),
  addGame: (game) => ipcRenderer.invoke('games:add', game),
  updateGame: (id, game) => ipcRenderer.invoke('games:update', id, game),
  removeGame: (id) => ipcRenderer.invoke('games:remove', id),
  openGame: (id) => ipcRenderer.invoke('games:open', id),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  onGameStatusChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('games:status-changed', listener);
    return () => ipcRenderer.removeListener('games:status-changed', listener);
  },
});
