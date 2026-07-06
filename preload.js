'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// nodeIntegration 关闭，渲染进程仅通过这里暴露的白名单接口与主进程通信。
contextBridge.exposeInMainWorld('flashbox', {
  getFlashStatus: () => ipcRenderer.invoke('flash:status'),
  listGames: () => ipcRenderer.invoke('games:list'),
  addGame: (game) => ipcRenderer.invoke('games:add', game),
  updateGame: (id, game) => ipcRenderer.invoke('games:update', id, game),
  removeGame: (id) => ipcRenderer.invoke('games:remove', id),
  openGame: (id) => ipcRenderer.invoke('games:open', id),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
