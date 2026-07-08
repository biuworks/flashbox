'use strict';

const cardsEl = document.getElementById('cards');
const formEl = document.getElementById('add-form');
const nameInput = document.getElementById('game-name');
const urlInput = document.getElementById('game-url');
const hideSelectorsInput = document.getElementById('game-hide-selectors');
const bannerEl = document.getElementById('flash-banner');

let currentGames = [];
const runningGameIds = new Set();

function buildDisplayCard(game, onEdit) {
  const card = document.createElement('div');
  card.className = 'card';
  if (runningGameIds.has(game.id)) {
    card.classList.add('running');
  }

  const title = document.createElement('h3');
  title.textContent = game.name;

  const url = document.createElement('p');
  url.className = 'url';
  url.textContent = game.url;

  const actions = document.createElement('div');
  actions.className = 'actions';

  const openBtn = document.createElement('button');
  const isRunning = runningGameIds.has(game.id);
  openBtn.textContent = isRunning ? '运行中' : '启动';
  openBtn.className = 'primary';
  openBtn.disabled = isRunning;
  openBtn.addEventListener('click', async () => {
    const startedAt = Date.now();
    openBtn.disabled = true;
    openBtn.textContent = '启动中';

    try {
      await window.flashbox.openGame(game.id);
      const elapsed = Date.now() - startedAt;
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 600 - elapsed)));
    } catch (err) {
      alert(err.message || '启动失败');
      openBtn.disabled = false;
      openBtn.textContent = '启动';
    } finally {
      renderGames(currentGames);
    }
  });

  const editBtn = document.createElement('button');
  editBtn.textContent = '编辑';
  editBtn.className = 'ghost';
  editBtn.addEventListener('click', onEdit);

  const removeBtn = document.createElement('button');
  removeBtn.textContent = '删除';
  removeBtn.className = 'danger';
  removeBtn.addEventListener('click', async () => {
    if (confirm(`确定要删除「${game.name}」吗？`)) {
      const updated = await window.flashbox.removeGame(game.id);
      renderGames(updated);
    }
  });

  actions.appendChild(openBtn);
  actions.appendChild(editBtn);
  actions.appendChild(removeBtn);

  card.appendChild(title);
  card.appendChild(url);
  card.appendChild(actions);
  return card;
}

function buildEditCard(game, onCancel) {
  const card = document.createElement('div');
  card.className = 'card editing';

  const nameField = document.createElement('input');
  nameField.type = 'text';
  nameField.value = game.name;
  nameField.placeholder = '游戏名称';

  const urlField = document.createElement('input');
  urlField.type = 'text';
  urlField.value = game.url;
  urlField.placeholder = '网址';

  const hideField = document.createElement('input');
  hideField.type = 'text';
  hideField.value = (game.hideSelectors || []).join(', ');
  hideField.placeholder = '要隐藏的元素 CSS 选择器，逗号分隔（可选）';

  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '游戏窗口里按 F12 打开开发者工具，右键想隐藏的元素选"检查"，就能找到它的 CSS 选择器。';

  const actions = document.createElement('div');
  actions.className = 'actions';

  const saveBtn = document.createElement('button');
  saveBtn.textContent = '保存';
  saveBtn.className = 'primary';
  saveBtn.addEventListener('click', async () => {
    try {
      const updated = await window.flashbox.updateGame(game.id, {
        name: nameField.value,
        url: urlField.value,
        hideSelectors: hideField.value,
      });
      renderGames(updated);
    } catch (err) {
      alert(err.message || '保存失败');
    }
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '取消';
  cancelBtn.className = 'ghost';
  cancelBtn.addEventListener('click', onCancel);

  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);

  card.appendChild(nameField);
  card.appendChild(urlField);
  card.appendChild(hideField);
  card.appendChild(hint);
  card.appendChild(actions);
  return card;
}

function renderGames(games) {
  currentGames = games;
  cardsEl.innerHTML = '';

  if (!games.length) {
    cardsEl.innerHTML = '<p class="empty">还没有游戏，添加一个试试吧</p>';
    return;
  }

  games.forEach((game) => {
    const showDisplay = () => {
      const display = buildDisplayCard(game, showEdit);
      cardsEl.replaceChild(display, cardsEl.querySelector(`[data-game-id="${game.id}"]`));
    };
    const showEdit = () => {
      const edit = buildEditCard(game, showDisplay);
      edit.dataset.gameId = game.id;
      cardsEl.replaceChild(edit, cardsEl.querySelector(`[data-game-id="${game.id}"]`));
    };

    const card = buildDisplayCard(game, showEdit);
    card.dataset.gameId = game.id;
    cardsEl.appendChild(card);
  });
}

async function loadGames() {
  const [games, runningIds] = await Promise.all([
    window.flashbox.listGames(),
    window.flashbox.listRunningGames(),
  ]);
  runningGameIds.clear();
  runningIds.forEach((id) => runningGameIds.add(id));
  renderGames(games);
}

async function loadFlashStatus() {
  const status = await window.flashbox.getFlashStatus();
  if (status.exists) {
    bannerEl.classList.add('hidden');
    return;
  }
  bannerEl.classList.remove('hidden');
  bannerEl.innerHTML =
    `⚠️ 未检测到 Flash 插件文件 <code>${status.fileName}</code>，Flash 内容无法运行。<br/>` +
    '请参考 README 获取插件并放入 <code>plugins</code> 目录后重启 FlashBox。<br/>' +
    `期望路径：<code>${status.path}</code>`;
}

formEl.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const games = await window.flashbox.addGame({
      name: nameInput.value,
      url: urlInput.value,
      hideSelectors: hideSelectorsInput.value,
    });
    nameInput.value = '';
    urlInput.value = '';
    hideSelectorsInput.value = '';
    renderGames(games);
  } catch (err) {
    alert(err.message || '添加失败');
  }
});

loadFlashStatus();
loadGames();

window.flashbox.onGameStatusChanged(({ id, running }) => {
  if (running) {
    runningGameIds.add(id);
  } else {
    runningGameIds.delete(id);
  }
  renderGames(currentGames);
});
