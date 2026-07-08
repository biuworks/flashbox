'use strict';

const path = require('path');
const { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen } = require('electron');
const { checkFlashPlugin, FLASH_VERSION } = require('./lib/flashLocator');
const gameStore = require('./lib/gameStore');

// Electron 11.5.0 是最后一批仍可用 PPAPI Flash 的版本。
const flashStatus = checkFlashPlugin();

app.commandLine.appendSwitch('ppapi-flash-path', flashStatus.path);
app.commandLine.appendSwitch('ppapi-flash-version', FLASH_VERSION);
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('allow-running-insecure-content');

let mainWindow = null;
const gameWindows = new Map();

function notifyGameStatusChanged(id, running) {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send('games:status-changed', { id, running });
    }
  });
}

function listRunningGameIds() {
  return Array.from(gameWindows.entries())
    .filter(([, win]) => win && !win.isDestroyed())
    .map(([id]) => id);
}

function getCachedWindowSize(game) {
  const width = Number(game && game.windowSize && game.windowSize.width);
  const height = Number(game && game.windowSize && game.windowSize.height);

  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < 320 || height < 240) return null;

  const display = screen.getPrimaryDisplay();
  const { width: workAreaWidth, height: workAreaHeight } = display.workAreaSize;
  if (width >= workAreaWidth - 120 || height >= workAreaHeight - 160) return null;

  return {
    width: Math.round(width),
    height: Math.round(height),
  };
}

function clampGameWindowSize(width, height, display) {
  const maxWidth = display.workAreaSize.width - 40;
  const maxHeight = display.workAreaSize.height - 120;
  const targetWidth = Math.max(320, Math.min(Math.round(width), maxWidth));
  let targetHeight = Math.max(240, Math.min(Math.round(height), maxHeight));

  const sixteenTenHeight = Math.round(targetWidth * 10 / 16);
  if (targetHeight > sixteenTenHeight + 96) {
    targetHeight = Math.max(240, Math.min(targetHeight, sixteenTenHeight));
  }

  return { width: targetWidth, height: targetHeight };
}

function isBlankBottomRow(buffer, width, y) {
  const sampleStep = Math.max(1, Math.floor(width / 240));
  let samples = 0;
  let darkSamples = 0;
  let minBrightness = 255;
  let maxBrightness = 0;

  for (let x = 0; x < width; x += sampleStep) {
    const offset = (y * width + x) * 4;
    const brightness = (buffer[offset] + buffer[offset + 1] + buffer[offset + 2]) / 3;
    samples += 1;
    if (brightness >= 18 && brightness <= 58) darkSamples += 1;
    minBrightness = Math.min(minBrightness, brightness);
    maxBrightness = Math.max(maxBrightness, brightness);
  }

  return samples > 0 && darkSamples / samples > 0.98 && maxBrightness - minBrightness < 8;
}

function trimBottomBlankArea(win, onSized) {
  if (!win || win.isDestroyed() || win.isFullScreen()) return;

  const [contentWidth, contentHeight] = win.getContentSize();
  if (contentWidth < 320 || contentHeight < 320) return;

  win.webContents
    .capturePage({ x: 0, y: 0, width: contentWidth, height: contentHeight })
    .then((image) => {
      if (!win || win.isDestroyed() || win.isFullScreen()) return;

      const { width, height } = image.getSize();
      if (!width || !height) return;

      const buffer = image.toBitmap();
      let blankRows = 0;
      for (let y = height - 1; y >= 0; y -= 1) {
        if (!isBlankBottomRow(buffer, width, y)) break;
        blankRows += 1;
      }

      const trimHeight = Math.round(blankRows * contentHeight / height);
      if (trimHeight < 16 || trimHeight > 160) return;

      const targetHeight = contentHeight - trimHeight;
      win.setContentSize(contentWidth, targetHeight);
      win.center();
      if (onSized) onSized({ width: contentWidth, height: targetHeight });
    })
    .catch(() => {});
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 960,
    height: 660,
    title: 'FlashBox 启动器',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const MEASURE_CONTENT_SIZE_SCRIPT = `(() => {
  const candidates = Array.from(document.querySelectorAll('object, embed, iframe, canvas'));
  let best = null;
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area > 40000 && (!best || area > best.area)) {
      best = { width: rect.width, height: rect.height, area };
    }
  }
  if (best) return { width: best.width, height: best.height, source: 'game' };
  return {
    width: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    source: 'page',
  };
})()`;

function fitWindowToPage(
  win,
  hideSelectors,
  { revealImmediately = false, revealFallbackDelayMs = 2600, onRevealed, onSized } = {}
) {
  let revealed = false;
  const reveal = () => {
    if (revealed || !win || win.isDestroyed()) return;
    revealed = true;
    win.show();
    if (onRevealed) onRevealed();
  };
  if (revealImmediately) {
    reveal();
  } else {
    setTimeout(reveal, revealFallbackDelayMs);
  }

  let trimTimer = null;
  const scheduleBottomTrim = () => {
    if (trimTimer) clearTimeout(trimTimer);
    trimTimer = setTimeout(() => trimBottomBlankArea(win, onSized), 500);
  };

  const applyPageCss = () => {
    const hideCss = (hideSelectors || [])
      .map((selector) => `${selector} { display: none !important; }`)
      .join('\n');
    const css = `html, body { overflow: hidden !important; }\n${hideCss}`;
    return win.webContents.insertCSS(css).catch(() => {});
  };

  const measureAndResize = () => {
    if (!win || win.isDestroyed() || win.isFullScreen()) {
      reveal();
      return;
    }

    win.webContents
      .executeJavaScript(MEASURE_CONTENT_SIZE_SCRIPT, true)
      .then(({ width, height, source }) => {
        if (!win || win.isDestroyed() || win.isFullScreen() || !width || !height) {
          reveal();
          return;
        }

        const hasGameContent = source === 'game';
        if (!revealed && !hasGameContent) {
          return;
        }

        const display = screen.getDisplayMatching(win.getBounds());
        const { width: targetWidth, height: targetHeight } = clampGameWindowSize(width, height, display);

        const [curWidth, curHeight] = win.getContentSize();
        if (Math.abs(curWidth - targetWidth) > 2 || Math.abs(curHeight - targetHeight) > 2) {
          win.setContentSize(targetWidth, targetHeight);
          win.center();
        }
        if (onSized && hasGameContent) onSized({ width: targetWidth, height: targetHeight });
        reveal();
        if (hasGameContent) scheduleBottomTrim();
      })
      .catch(() => {
        reveal();
      });
  };

  const reapplyWithCss = () => {
    applyPageCss().then(() => {
      measureAndResize();
      setTimeout(measureAndResize, 400);
      setTimeout(measureAndResize, 800);
      setTimeout(measureAndResize, 1200);
      setTimeout(measureAndResize, 1800);
      setTimeout(measureAndResize, 2400);
    });
  };

  let inPageTimer = null;
  const measureDebounced = () => {
    if (inPageTimer) clearTimeout(inPageTimer);
    inPageTimer = setTimeout(measureAndResize, 200);
  };

  win.webContents.on('dom-ready', reapplyWithCss);
  win.webContents.on('did-finish-load', reapplyWithCss);
  win.webContents.on('did-navigate-in-page', measureDebounced);

  win.on('leave-full-screen', () => {
    setTimeout(measureAndResize, 200);
    setTimeout(scheduleBottomTrim, 800);
  });
}

function attachWindowShortcuts(win) {
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F12') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
}

function attachPopupHandler(win, hideSelectors) {
  win.webContents.on('new-window', (event, url, frameName, disposition, options) => {
    event.preventDefault();

    const popup = new BrowserWindow({
      ...options,
      show: false,
      backgroundColor: '#000000',
      useContentSize: true,
      resizable: false,
      webPreferences: {
        ...(options && options.webPreferences),
        plugins: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    popup.loadURL(url);
    attachPopupHandler(popup, hideSelectors);
    attachWindowShortcuts(popup);
    fitWindowToPage(popup, hideSelectors);

    event.newGuest = popup;
  });
}

function openGameWindow(game) {
  const existing = gameWindows.get(game.id);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return Promise.resolve(true);
  }

  const cachedSize = getCachedWindowSize(game);
  let lastSavedSize = cachedSize;
  let resolveOpened;
  const opened = new Promise((resolve) => {
    resolveOpened = resolve;
  });
  const gameWindow = new BrowserWindow({
    width: cachedSize ? cachedSize.width : 1200,
    height: cachedSize ? cachedSize.height : 800,
    show: false,
    backgroundColor: '#000000',
    useContentSize: true,
    resizable: false,
    title: game.name,
    webPreferences: {
      plugins: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  gameWindow.loadURL(game.url);
  attachPopupHandler(gameWindow, game.hideSelectors);
  attachWindowShortcuts(gameWindow);
  fitWindowToPage(gameWindow, game.hideSelectors, {
    revealImmediately: Boolean(cachedSize),
    revealFallbackDelayMs: 2600,
    onRevealed: () => resolveOpened(true),
    onSized: (size) => {
      if (
        lastSavedSize &&
        Math.abs(lastSavedSize.width - size.width) <= 2 &&
        Math.abs(lastSavedSize.height - size.height) <= 2
      ) {
        return;
      }

      lastSavedSize = size;
      gameStore.updateGameWindowSize(game.id, size);
    },
  });

  gameWindow.on('closed', () => {
    gameWindows.delete(game.id);
    notifyGameStatusChanged(game.id, false);
    resolveOpened(false);
  });

  gameWindows.set(game.id, gameWindow);
  notifyGameStatusChanged(game.id, true);
  return opened;
}

function registerIpcHandlers() {
  ipcMain.handle('flash:status', () => checkFlashPlugin());

  ipcMain.handle('games:list', () => gameStore.listGames());

  ipcMain.handle('games:running', () => listRunningGameIds());

  ipcMain.handle('games:add', (_event, payload) => gameStore.addGame(payload));

  ipcMain.handle('games:update', (_event, id, payload) => gameStore.updateGame(id, payload));

  ipcMain.handle('games:remove', (_event, id) => gameStore.removeGame(id));

  ipcMain.handle('games:open', async (_event, id) => {
    const game = gameStore.getGame(id);
    if (!game) {
      throw new Error('游戏不存在，可能已被删除');
    }
    return openGameWindow(game);
  });

  ipcMain.handle('shell:openExternal', (_event, url) => shell.openExternal(url));
}

function warnIfFlashMissing() {
  if (flashStatus.exists) return;

  dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Flash 插件缺失',
    message:
      `未找到 Flash 插件文件：\n${flashStatus.path}\n\n` +
      '请参考 README 获取 pepflashplayer.dll 并放入 plugins 目录后重启 FlashBox，' +
      '否则游戏页面中的 Flash 内容无法运行。',
    buttons: ['我知道了'],
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerIpcHandlers();
  createMainWindow();
  warnIfFlashMissing();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
