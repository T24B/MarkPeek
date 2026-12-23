const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const SMOKE = process.argv.includes('--smoke-test');

let win = null;
let winState = { dirty: false, filePath: null };
let forceClose = false;

const baseName = (p) => (typeof p === 'string' ? p.split(/[\\/]/).pop() : '');

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 800,
    minHeight: 520,
    title: 'MarkPeek',
    show: !SMOKE,
    backgroundColor: '#ffffff',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: SMOKE ? ['--smoke-test'] : [],
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  win.once('ready-to-show', () => {
    if (!SMOKE) win.show();
  });

  win.on('close', onWindowClose);
  win.on('closed', () => {
    win = null;
  });

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function onWindowClose(e) {
  if (forceClose || SMOKE || !winState.dirty || !win) return;
  e.preventDefault();
  promptCloseWithUnsaved();
}

async function promptCloseWithUnsaved() {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['保存', '不保存', '取消'],
    defaultId: 0,
    cancelId: 2,
    title: 'MarkPeek',
    message: '当前文档有未保存的更改',
    detail: `是否保存对「${baseName(winState.filePath) || '当前文档'}」的更改？`,
  });
  if (!win || response === 2) return;
  if (response === 1 || !winState.filePath) {
    forceClose = true;
    win.close();
    return;
  }
  const content = await requestEditorContent();
  if (content === null || !win) return;
  try {
    await fs.promises.writeFile(winState.filePath, content, 'utf8');
  } catch (err) {
    dialog.showErrorBox('保存失败', err.message || String(err));
    return;
  }
  winState.dirty = false;
  forceClose = true;
  win.close();
}

function requestEditorContent() {
  return new Promise((resolve) => {
    ipcMain.once('app:content', (_e, content) => resolve(typeof content === 'string' ? content : null));
    win.webContents.send('app:get-content');
  });
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开…', accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu:open') },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => win && win.webContents.send('menu:save') },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function readFileResult(filePath) {
  try {
    const content = await fs.promises.readFile(filePath, 'utf8');
    return { path: filePath, content };
  } catch (err) {
    dialog.showErrorBox('无法打开文件', err.message || String(err));
    return { canceled: true };
  }
}

function registerIpc() {
  ipcMain.handle('file:open-dialog', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '打开 Markdown 文件',
      properties: ['openFile'],
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'txt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    return readFileResult(r.filePaths[0]);
  });

  ipcMain.handle('file:read', (_e, p) => {
    if (typeof p !== 'string' || !p) return { canceled: true };
    return readFileResult(p);
  });

  ipcMain.handle('file:save', async (_e, payload) => {
    const p = payload && payload.path;
    const content = payload && payload.content;
    if (typeof p !== 'string' || typeof content !== 'string') return { ok: false };
    try {
      await fs.promises.writeFile(p, content, 'utf8');
      return { ok: true };
    } catch (err) {
      dialog.showErrorBox('保存失败', err.message || String(err));
      return { ok: false };
    }
  });

  ipcMain.handle('dialog:unsaved', async () => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['保存', '不保存', '取消'],
      defaultId: 0,
      cancelId: 2,
      title: 'MarkPeek',
      message: '当前文档有未保存的更改',
      detail: `是否保存对「${baseName(winState.filePath) || '当前文档'}」的更改？`,
    });
    return ['save', 'discard', 'cancel'][response] || 'cancel';
  });

  ipcMain.handle('shell:open-external', async (_e, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) await shell.openExternal(url);
  });

  ipcMain.on('state:update', (_e, state) => {
    if (!state || typeof state !== 'object') return;
    winState = {
      dirty: !!state.dirty,
      filePath: typeof state.filePath === 'string' ? state.filePath : null,
    };
  });
}

async function runSmokeTest() {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'markpeek-smoke-'));
  const mdPath = path.join(dir, 'sample.md');
  const sample = [
    '# 标题一',
    '',
    '普通段落 **粗体** *斜体* ~~删除线~~ [链接](https://example.com)',
    '',
    '- [x] 已完成',
    '- [ ] 未完成',
    '',
    '| A | B |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    '![图](./img.png)',
    '',
  ].join('\n');
  await fs.promises.writeFile(mdPath, sample, 'utf8');

  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [mdPath] });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code);
  const waitFor = async (expr, timeout = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await js(expr)) return true;
      } catch {}
      await wait(100);
    }
    return false;
  };

  let failed = 0;
  const check = (name, cond, extra = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
  };

  try {
    if (win.webContents.isLoading()) {
      await new Promise((r) => win.webContents.once('did-finish-load', r));
    }
    await wait(300);

    const initial = await js(`({
      title: document.title,
      emptyVisible: !document.getElementById('empty-state').classList.contains('hidden'),
    })`);
    check('初始标题为 MarkPeek', initial.title === 'MarkPeek', initial.title);
    check('初始显示空状态引导', initial.emptyVisible === true);

    await js(`document.getElementById('open-btn').click()`);
    const opened = await waitFor(`!!document.querySelector('#preview h1')`);
    check('打开文件后预览出现内容', opened);

    const s1 = await js(`(() => {
      const q = (sel) => document.querySelector(sel);
      const img = q('#preview img');
      return {
        title: document.title,
        h1: q('#preview h1') ? q('#preview h1').textContent : '',
        strong: !!q('#preview strong'),
        em: !!q('#preview em'),
        del: !!q('#preview del, #preview s'),
        table: !!q('#preview table'),
        checked: document.querySelectorAll('#preview input[type=checkbox]:checked').length,
        unchecked: document.querySelectorAll('#preview input[type=checkbox]:not(:checked)').length,
        hljsSpan: !!q('#preview pre.hljs span'),
        imgSrc: img ? img.getAttribute('src') : '',
        emptyHidden: document.getElementById('empty-state').classList.contains('hidden'),
        docName: document.getElementById('doc-name').textContent,
        editorLen: window.__markpeekTest ? window.__markpeekTest.getContent().length : -1,
      };
    })()`);

    check('标题为 sample.md — MarkPeek', s1.title === 'sample.md — MarkPeek', s1.title);
    check('H1 渲染', s1.h1 === '标题一', s1.h1);
    check('GFM：粗体/斜体/删除线', s1.strong && s1.em && s1.del);
    check('GFM：表格', s1.table);
    check('GFM：任务列表（1 勾选 1 未勾）', s1.checked === 1 && s1.unchecked === 1, `${s1.checked}/${s1.unchecked}`);
    check('代码高亮（highlight.js token）', s1.hljsSpan);
    check('相对路径图片解析为 file:// URL', /^file:\/\/\/.*\/img\.png$/i.test(s1.imgSrc), s1.imgSrc);
    check('空状态已隐藏', s1.emptyHidden);
    check('工具栏显示文件名', s1.docName === 'sample.md', s1.docName);
    check('编辑区载入原文', s1.editorLen === sample.length, `${s1.editorLen}/${sample.length}`);

    await js(`window.__markpeekTest.insertAtEnd('追加一行\\n')`);
    const dirtyShown = await waitFor(`document.title.startsWith('●')`);
    check('编辑后标题出现 ● 未保存标记', dirtyShown);

    const s2 = await js(`({
      title: document.title,
      badge: !document.getElementById('dirty-badge').hidden,
      previewHasAppended: document.querySelector('#preview').textContent.includes('追加一行'),
    })`);
    check('未保存标记在标题中', s2.title === '●sample.md — MarkPeek', s2.title);
    check('工具栏显示未保存徽标', s2.badge);
    check('编辑后预览实时更新', s2.previewHasAppended);

    win.webContents.send('menu:save');
    const cleanAgain = await waitFor(`!document.title.startsWith('●')`);
    check('保存后 ● 标记消失', cleanAgain);

    const disk = await fs.promises.readFile(mdPath, 'utf8');
    check('磁盘文件包含新增内容', disk === sample + '追加一行\n');

    const s3 = await js(`({ title: document.title, badge: !document.getElementById('dirty-badge').hidden })`);
    check('保存后标题恢复', s3.title === 'sample.md — MarkPeek', s3.title);
    check('保存后徽标隐藏', s3.badge === false);
  } catch (err) {
    failed++;
    console.error('SMOKE ERROR', err);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  console.log(failed === 0 ? 'SMOKE RESULT: ALL PASS' : `SMOKE RESULT: ${failed} FAILED`);
  app.exit(failed === 0 ? 0 : 1);
}

app.whenReady().then(async () => {
  registerIpc();
  buildMenu();
  createWindow();
  if (SMOKE) await runSmokeTest();
});

app.on('window-all-closed', () => {
  app.quit();
});
