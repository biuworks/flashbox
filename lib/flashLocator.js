'use strict';

/**
 * Flash 插件定位模块。
 *
 * 开发环境下插件放在 <项目根目录>/plugins 下；
 * electron-builder 通过 extraResources 把 plugins 目录复制到
 * <安装目录>/resources/plugins，打包后需要从 process.resourcesPath 下查找。
 */

const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const PLUGIN_FILE_NAME = 'pepflashplayer.dll';
// 需要与 dll 实际版本一致，否则 Chromium 可能拒绝加载插件
const FLASH_VERSION = '34.0.0.308';

function getPluginDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'plugins')
    : path.join(__dirname, '..', 'plugins');
}

function getFlashPluginPath() {
  return path.join(getPluginDir(), PLUGIN_FILE_NAME);
}

function checkFlashPlugin() {
  const pluginPath = getFlashPluginPath();
  return {
    exists: fs.existsSync(pluginPath),
    path: pluginPath,
    version: FLASH_VERSION,
    fileName: PLUGIN_FILE_NAME,
  };
}

module.exports = {
  getFlashPluginPath,
  checkFlashPlugin,
  FLASH_VERSION,
  PLUGIN_FILE_NAME,
};
