'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_GAMES = [
  {
    id: 'default-4399',
    name: '4399 小游戏',
    url: 'https://www.4399.com/',
    isDefault: true,
  },
];

function getStorePath() {
  return path.join(app.getPath('userData'), 'games.json');
}

function generateId() {
  return `g_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function writeStore(games) {
  const storePath = getStorePath();
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(games, null, 2), 'utf-8');
}

function readStore() {
  const storePath = getStorePath();
  if (!fs.existsSync(storePath)) {
    writeStore(DEFAULT_GAMES);
    return DEFAULT_GAMES.slice();
  }
  try {
    const raw = fs.readFileSync(storePath, 'utf-8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : DEFAULT_GAMES.slice();
  } catch (err) {
    return DEFAULT_GAMES.slice();
  }
}

function listGames() {
  return readStore();
}

function getGame(id) {
  return readStore().find((game) => game.id === id) || null;
}

function normalizeHideSelectors(raw) {
  if (Array.isArray(raw)) raw = raw.join('\n');
  return [...new Set(String(raw || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
}

function validateGameInput({ name, url }) {
  const trimmedName = (name || '').trim();
  const trimmedUrl = (url || '').trim();

  if (!trimmedName) {
    throw new Error('游戏名称不能为空');
  }
  if (!/^https?:\/\//i.test(trimmedUrl)) {
    throw new Error('请输入以 http:// 或 https:// 开头的网址');
  }

  return { trimmedName, trimmedUrl };
}

function addGame({ name, url, hideSelectors } = {}) {
  const { trimmedName, trimmedUrl } = validateGameInput({ name, url });

  const games = readStore();
  games.push({
    id: generateId(),
    name: trimmedName,
    url: trimmedUrl,
    isDefault: false,
    hideSelectors: normalizeHideSelectors(hideSelectors),
  });
  writeStore(games);
  return games;
}

function updateGame(id, { name, url, hideSelectors } = {}) {
  const { trimmedName, trimmedUrl } = validateGameInput({ name, url });

  const games = readStore();
  const target = games.find((game) => game.id === id);
  if (!target) {
    throw new Error('游戏不存在，可能已被删除');
  }

  target.name = trimmedName;
  target.url = trimmedUrl;
  target.hideSelectors = normalizeHideSelectors(hideSelectors);

  writeStore(games);
  return games;
}

function updateGameWindowSize(id, { width, height }) {
  const normalizedWidth = Math.round(Number(width));
  const normalizedHeight = Math.round(Number(height));
  if (
    !Number.isFinite(normalizedWidth) ||
    !Number.isFinite(normalizedHeight) ||
    normalizedWidth < 320 ||
    normalizedHeight < 240
  ) {
    return;
  }

  const games = readStore();
  const target = games.find((game) => game.id === id);
  if (!target) return;

  target.windowSize = { width: normalizedWidth, height: normalizedHeight };
  writeStore(games);
}

function removeGame(id) {
  const games = readStore().filter((game) => game.id !== id);
  writeStore(games);
  return games;
}

module.exports = {
  listGames,
  getGame,
  addGame,
  updateGame,
  updateGameWindowSize,
  removeGame,
  getStorePath,
};
