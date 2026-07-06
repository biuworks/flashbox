'use strict';

const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron');
const { checkFlashPlugin, FLASH_VERSION } = require('./lib/flashLocator');
const gameStore = require('./lib/gameStore');

// Electron 锁定 11.5.0（基于 Chromium 87，最后一个支持 PPAPI Flash 的版本），
// 严禁升级 electron 依赖，否则 Flash 支持会被彻底移除。
const flashStatus = checkFlashPlugin();

// 以下命令行开关必须在 app ready 之前设置，ready 之后设置无效。
app.commandLine.appendSwitch('ppapi-flash-path', flashStatus.path);
app.commandLine.appendSwitch('ppapi-flash-version', FLASH_VERSION);
app.commandLine.appendSwitch('no-sandbox'); // 部分系统缺这个 Flash 子进程起不来
app.commandLine.appendSwitch('allow-running-insecure-content'); // 老页游多为 http

let mainWindow = null;
const gameWindows = new Map();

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
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// 优先量页面里最大的 <object>/<embed>/<iframe>/<canvas>（Flash/游戏内容通常
// 装在这些标签里），这样页头页脚等装饰内容不会被算进窗口尺寸；量不到时才
// 退回量整个页面的滚动尺寸。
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
  if (best) return { width: best.width, height: best.height };
  return {
    width: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
  };
})()`;

/**
 * 每个老页游的设计分辨率都不一样，写死窗口大小会导致滚动条或大片留白。
 * 这里在页面加载完后按实际内容量出尺寸，把窗口自动调整贴合并锁定
 * （resizable: false，不允许手动拖拽），同时按 hideSelectors 隐藏指定元素、
 * 关闭 html/body 滚动条。Flash 内容可能异步撑开容器，所以量两次：CSS 生效后
 * 立即量一次，延迟 1.2 秒（等 Flash 初始化完）再量一次。
 */
function fitWindowToPage(win, hideSelectors) {
  const applyPageCss = () => {
    const hideCss = (hideSelectors || [])
      .map((selector) => `${selector} { display: none !important; }`)
      .join('\n');
    const css = `html, body { overflow: hidden !important; }\n${hideCss}`;
    return win.webContents.insertCSS(css).catch(() => {});
  };

  const measureAndResize = () => {
    // 全屏状态下不需要（也不应该）按网页内容调整窗口尺寸
    if (!win || win.isDestroyed() || win.isFullScreen()) return;

    win.webContents
      .executeJavaScript(MEASURE_CONTENT_SIZE_SCRIPT, true)
      .then(({ width, height }) => {
        if (!win || win.isDestroyed() || win.isFullScreen() || !width || !height) return;

        const display = screen.getDisplayMatching(win.getBounds());
        const targetWidth = Math.max(320, Math.min(Math.round(width), display.workAreaSize.width - 40));
        const targetHeight = Math.max(240, Math.min(Math.round(height), display.workAreaSize.height - 80));

        win.setContentSize(targetWidth, targetHeight);
        win.center();
      })
      .catch(() => {
        // 页面还没准备好或已跳转，忽略即可，不影响窗口正常使用
      });
  };

  win.webContents.on('did-finish-load', () => {
    applyPageCss().then(() => {
      measureAndResize();
      setTimeout(measureAndResize, 1200);
    });
  });

  // 从全屏切回窗口模式时，按网页当前实际内容重新计算一次窗口大小
  win.on('leave-full-screen', () => setTimeout(measureAndResize, 200));
}

/**
 * F11 切换真全屏 / 自适应锁定窗口两种模式；F12 开关开发者工具
 * （方便用户自己找元素的 CSS 选择器，填到"编辑游戏"的隐藏元素设置里）。
 */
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

/**
 * 拦截页游弹出的新窗口（充值/公告等），保证弹窗也能加载 Flash。
 *
 * 注意：Electron 15+ 才有 webContents.setWindowOpenHandler，
 * 本项目锁定的 11.5.0 没有该 API，这里用 11.5.0 上等价的
 * 'new-window' 事件实现同样的效果（拦截默认弹窗 + 以 plugins:true 重建窗口）。
 */
function attachPopupHandler(win) {
  win.webContents.on('new-window', (event, url, frameName, disposition, options) => {
    event.preventDefault();

    const popup = new BrowserWindow({
      ...options,
      useContentSize: true,
      resizable: false, // 按内容自动锁定大小，不允许用户手动拖拽
      webPreferences: {
        ...(options && options.webPreferences),
        plugins: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    popup.setMenuBarVisibility(false);
    popup.loadURL(url);
    attachPopupHandler(popup); // 弹窗里再弹窗（多级弹窗）同样需要处理
    attachWindowShortcuts(popup);
    fitWindowToPage(popup);

    event.newGuest = popup;
  });
}

function openGameWindow(game) {
  const existing = gameWindows.get(game.id);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return;
  }

  const gameWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    useContentSize: true, // width/height 按网页内容区计算，避免被标题栏/边框吃掉几十像素
    resizable: false, // 按网页实际内容自动锁定窗口大小，不允许用户手动拖拽调整
    title: game.name,
    webPreferences: {
      plugins: true, // 不开启则 Flash 内容不会被加载
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  gameWindow.setMenuBarVisibility(false);
  gameWindow.loadURL(game.url);
  attachPopupHandler(gameWindow);
  attachWindowShortcuts(gameWindow);
  fitWindowToPage(gameWindow, game.hideSelectors);

  gameWindow.on('closed', () => {
    gameWindows.delete(game.id);
  });

  gameWindows.set(game.id, gameWindow);
}

function registerIpcHandlers() {
  ipcMain.handle('flash:status', () => checkFlashPlugin());

  ipcMain.handle('games:list', () => gameStore.listGames());

  ipcMain.handle('games:add', (_event, payload) => gameStore.addGame(payload));

  ipcMain.handle('games:update', (_event, id, payload) => gameStore.updateGame(id, payload));

  ipcMain.handle('games:remove', (_event, id) => gameStore.removeGame(id));

  ipcMain.handle('games:open', (_event, id) => {
    const game = gameStore.getGame(id);
    if (!game) {
      throw new Error('游戏不存在，可能已被删除');
    }
    openGameWindow(game);
    return true;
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
