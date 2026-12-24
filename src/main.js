const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const SMOKE = process.argv.includes('--smoke-test');

if (SMOKE) {
  try {
    app.setPath('userData', path.join(os.tmpdir(), `markpeek-smoke-userdata-${process.pid}`));
  } catch {}
}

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

/* ---------- config ---------- */

const DEFAULT_CONFIG = {
  provider: 'ollama',
  ollamaEndpoint: 'http://127.0.0.1:11434',
  openaiEndpoint: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: '',
  targetLang: 'auto',
};

const LANGS = new Set(['auto', 'zh', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru']);

const LANGUAGE_NAMES = {
  zh: '简体中文 (Simplified Chinese)',
  en: 'English',
  ja: '日本語 (Japanese)',
  ko: '한국어 (Korean)',
  fr: 'Français (French)',
  de: 'Deutsch (German)',
  es: 'Español (Spanish)',
  ru: 'Русский (Russian)',
};

let configCache = null;

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function normalizeConfig(c) {
  const cleanUrl = (v, fallback) =>
    typeof v === 'string' && v.trim() ? v.trim().replace(/\/+$/, '') : fallback;
  return {
    provider: c.provider === 'openai' ? 'openai' : 'ollama',
    ollamaEndpoint: cleanUrl(c.ollamaEndpoint, DEFAULT_CONFIG.ollamaEndpoint),
    openaiEndpoint: cleanUrl(c.openaiEndpoint, DEFAULT_CONFIG.openaiEndpoint),
    apiKey: typeof c.apiKey === 'string' ? c.apiKey.trim() : '',
    model: typeof c.model === 'string' ? c.model.trim() : '',
    targetLang: typeof c.targetLang === 'string' && LANGS.has(c.targetLang) ? c.targetLang : 'auto',
  };
}

function loadConfig() {
  if (configCache) return configCache;
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {}
  configCache = normalizeConfig({ ...DEFAULT_CONFIG, ...(data && typeof data === 'object' ? data : {}) });
  return configCache;
}

function saveConfig(patch) {
  const next = normalizeConfig({
    ...loadConfig(),
    ...(patch && typeof patch === 'object' ? patch : {}),
  });
  configCache = next;
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('save config failed', err);
  }
  return next;
}

/* ---------- translation helpers ---------- */

function authHeaders(config) {
  return config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};
}

function friendlyNetError(err) {
  if (!err) return '未知错误';
  const cause = err.cause;
  const code = cause && (cause.code || cause.errno);
  if (err.name === 'TimeoutError') return '连接超时';
  if (err.name === 'AbortError') return '已取消';
  if (code === 'ECONNREFUSED') return '连接被拒绝（服务未启动？）';
  if (code === 'ENOTFOUND') return '无法解析地址（请检查端点 URL）';
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT') return '网络连接中断';
  const msg = String((err && err.message) || err);
  if (/fetch failed/i.test(msg)) return '无法连接到服务（请检查网络或端点）';
  return msg;
}

async function fetchJson(url, { timeout = 5000, headers = {}, method = 'GET' } = {}) {
  const res = await fetch(url, { method, headers, signal: AbortSignal.timeout(timeout) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok) {
    const m = json && (json.error?.message || json.error || json.message);
    throw new Error(m ? (typeof m === 'string' ? m : JSON.stringify(m)) : `HTTP ${res.status}`);
  }
  return json;
}

async function readErrorBody(res) {
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text);
      const m = j && (j.error?.message || j.error || j.message);
      if (m) return typeof m === 'string' ? m : JSON.stringify(m);
    } catch {}
    return `HTTP ${res.status}${text ? '：' + text.slice(0, 200) : ''}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function* readResponseLines(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) yield line;
    }
  }
  buf += decoder.decode();
  if (buf.trim()) yield buf.trim();
}

async function checkOllama(config) {
  try {
    const json = await fetchJson(`${config.ollamaEndpoint}/api/tags`, {
      timeout: 4000,
      headers: authHeaders(config),
    });
    const models = (Array.isArray(json && json.models) ? json.models : [])
      .map((m) => m && (m.name || m.model))
      .filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, message: friendlyNetError(err) };
  }
}

function splitMarkdownChunks(text, maxLen = 12000) {
  if (text.length <= maxLen) return [text];
  const lines = text.split(/(?<=\n)/);
  const chunks = [];
  let cur = '';
  let inFence = false;
  let fenceChar = '';
  for (const line of lines) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    const isBlank = /^\s*$/.test(line);
    if (!inFence && cur.length > 0 && cur.length + line.length > maxLen) {
      chunks.push(cur);
      cur = '';
    }
    cur += line;
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (fenceMatch[1][0] === fenceChar) {
        inFence = false;
      }
    }
    if (!inFence && isBlank && cur.length >= maxLen * 0.5) {
      chunks.push(cur);
      cur = '';
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

function buildMessages(text, targetName, partInfo) {
  const partClause = partInfo
    ? ` This is part ${partInfo.index} of ${partInfo.total} of a longer Markdown document; translate only this part and add no notes or extra context.`
    : '';
  const system =
    `You are a professional translator. Translate the provided Markdown document into ${targetName}. Rules:\n` +
    `- Translate only the natural-language text.\n` +
    `- Preserve the Markdown structure and syntax exactly (headings, lists, tables, emphasis, blockquotes, links, images).\n` +
    `- Do not translate fenced code blocks, inline code, URLs, file paths, or link/image targets.\n` +
    `- Output only the translated Markdown, with no explanations, notes, or code fences wrapping the whole text.${partClause}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: text },
  ];
}

async function translateChunk(config, text, targetName, partInfo, signal, onDelta) {
  if (config.provider === 'openai') {
    const res = await fetch(`${config.openaiEndpoint}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(config) },
      body: JSON.stringify({
        model: config.model,
        messages: buildMessages(text, targetName, partInfo),
        stream: true,
        temperature: 0.2,
      }),
      signal,
    });
    if (!res.ok) throw new Error(await readErrorBody(res));
    for await (const line of readResponseLines(res.body)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      let json;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      const delta = json && json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
      if (delta) onDelta(delta);
    }
  } else {
    const res = await fetch(`${config.ollamaEndpoint}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(config) },
      body: JSON.stringify({
        model: config.model,
        messages: buildMessages(text, targetName, partInfo),
        stream: true,
        think: false,
        options: { temperature: 0.2 },
      }),
      signal,
    });
    if (!res.ok) throw new Error(await readErrorBody(res));
    for await (const line of readResponseLines(res.body)) {
      let json;
      try {
        json = JSON.parse(line);
      } catch {
        continue;
      }
      if (json && json.error) throw new Error(String(json.error));
      const delta = json && json.message && json.message.content;
      if (delta) onDelta(delta);
      if (json && json.done) break;
    }
  }
}

const activeTranslations = new Map();
let pullAbort = null;
let installAbort = null;

const OLLAMA_INSTALLER_URLS = [
  'https://ollama.com/download/OllamaSetup.exe',
  'https://ghproxy.net/https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe',
];

function sendToRenderer(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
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

  ipcMain.handle('config:get', () => loadConfig());
  ipcMain.handle('config:set', (_e, patch) => saveConfig(patch));

  ipcMain.handle('translate:check', async () => {
    const config = loadConfig();
    if (config.provider === 'openai') {
      return { ok: true, models: config.model ? [config.model] : [] };
    }
    return checkOllama(config);
  });

  ipcMain.handle('translate:list-models', async (_e, opts) => {
    const config = normalizeConfig({ ...loadConfig(), ...(opts && typeof opts === 'object' ? opts : {}) });
    if (config.provider === 'openai') {
      try {
        const json = await fetchJson(`${config.openaiEndpoint}/models`, {
          timeout: 8000,
          headers: authHeaders(config),
        });
        const models = (Array.isArray(json && json.data) ? json.data : [])
          .map((m) => m && m.id)
          .filter(Boolean)
          .sort();
        return { ok: true, models };
      } catch (err) {
        return { ok: false, message: friendlyNetError(err) };
      }
    }
    const check = await checkOllama(config);
    return check.ok ? { ok: true, models: check.models } : { ok: false, message: check.message };
  });

  ipcMain.handle('translate:start', async (_e, payload) => {
    const id = String((payload && payload.id) || '');
    const source = typeof (payload && payload.source) === 'string' ? payload.source : '';
    const targetCode = typeof (payload && payload.targetLang) === 'string' ? payload.targetLang : 'zh';
    const targetName = LANGUAGE_NAMES[targetCode] || targetCode;
    const config = loadConfig();
    const controller = new AbortController();
    activeTranslations.set(id, controller);
    const send = (channel, data) => sendToRenderer(channel, data);
    try {
      const chunks = splitMarkdownChunks(source, 12000);
      for (let i = 0; i < chunks.length; i++) {
        if (controller.signal.aborted) break;
        const partInfo = chunks.length > 1 ? { index: i + 1, total: chunks.length } : null;
        await translateChunk(config, chunks[i], targetName, partInfo, controller.signal, (delta) =>
          send('translate:chunk', { id, text: delta })
        );
      }
      const aborted = controller.signal.aborted;
      send('translate:done', { id, aborted, error: null });
      return { ok: true, aborted };
    } catch (err) {
      const aborted = controller.signal.aborted || (err && err.name === 'AbortError');
      const error = aborted ? null : friendlyNetError(err);
      send('translate:done', { id, aborted, error });
      return { ok: false, aborted, error };
    } finally {
      activeTranslations.delete(id);
    }
  });

  ipcMain.on('translate:stop', (_e, id) => {
    const c = activeTranslations.get(String(id));
    if (c) c.abort();
  });

  ipcMain.handle('ollama:pull', async (_e, payload) => {
    const model = typeof (payload && payload.model) === 'string' ? payload.model.trim() : '';
    if (!model) return { ok: false, error: '模型名称为空' };
    const config = loadConfig();
    const controller = new AbortController();
    pullAbort = controller;
    try {
      const res = await fetch(`${config.ollamaEndpoint}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(config) },
        body: JSON.stringify({ model, stream: true }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(await readErrorBody(res));
      let lastStatus = '';
      for await (const line of readResponseLines(res.body)) {
        let json;
        try {
          json = JSON.parse(line);
        } catch {
          continue;
        }
        if (json && json.error) throw new Error(String(json.error));
        const status = (json && json.status) || '';
        const total = typeof json?.total === 'number' ? json.total : 0;
        const completed = typeof json?.completed === 'number' ? json.completed : 0;
        if (total > 0) {
          sendToRenderer('ollama:pull-progress', { model, status, total, completed });
        } else if (status && status !== lastStatus) {
          lastStatus = status;
          sendToRenderer('ollama:pull-progress', { model, status, total: 0, completed: 0 });
        }
        if (status === 'success') break;
      }
      return { ok: true };
    } catch (err) {
      const aborted = controller.signal.aborted || (err && err.name === 'AbortError');
      return { ok: false, aborted, error: aborted ? null : friendlyNetError(err) };
    } finally {
      pullAbort = null;
    }
  });

  ipcMain.on('ollama:pull-cancel', () => {
    if (pullAbort) pullAbort.abort();
  });

  ipcMain.handle('ollama:install', async () => {
    const controller = new AbortController();
    installAbort = controller;
    const send = (data) => sendToRenderer('ollama:install-progress', data);
    const dest = path.join(app.getPath('temp'), 'OllamaSetup.exe');
    let lastErr = '下载失败';
    try {
      for (let i = 0; i < OLLAMA_INSTALLER_URLS.length; i++) {
        const url = OLLAMA_INSTALLER_URLS[i];
        try {
          send({ stage: 'connecting', source: i });
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const total = Number(res.headers.get('content-length')) || 0;
          const ws = fs.createWriteStream(dest);
          let received = 0;
          let lastSent = 0;
          try {
            for await (const chunk of res.body) {
              ws.write(chunk);
              received += chunk.length;
              const now = Date.now();
              if (now - lastSent > 300) {
                lastSent = now;
                send({ stage: 'downloading', source: i, received, total });
              }
            }
            await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())));
          } catch (err) {
            ws.destroy();
            throw err;
          }
          if (received < 5 * 1024 * 1024) throw new Error('下载文件异常（体积过小）');
          send({ stage: 'launching', source: i, received, total: total || received });
          const child = spawn(dest, [], { detached: true, stdio: 'ignore' });
          child.unref();
          return { ok: true, launched: true, path: dest };
        } catch (err) {
          if (controller.signal.aborted || (err && err.name === 'AbortError')) {
            return { ok: false, aborted: true };
          }
          lastErr = friendlyNetError(err);
        }
      }
      return { ok: false, error: lastErr };
    } finally {
      installAbort = null;
    }
  });

  ipcMain.on('ollama:install-cancel', () => {
    if (installAbort) installAbort.abort();
  });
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

/* ---------- smoke test ---------- */

function startMockOllama() {
  const state = { prompts: [], calls: 0 };
  const server = http.createServer((req, res) => {
    res.on('error', () => {});
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'mock:latest' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', async () => {
        let json = {};
        try {
          json = JSON.parse(body);
        } catch {}
        state.calls++;
        state.prompts.push((json.messages && json.messages[0] && json.messages[0].content) || '');
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        const parts = ['# ', 'Title ', 'One\n\n', 'Translated ', 'paragraph.\n'];
        for (const p of parts) {
          if (res.destroyed || res.writableEnded) return;
          res.write(JSON.stringify({ message: { role: 'assistant', content: p }, done: false }) + '\n');
          await new Promise((r) => setTimeout(r, 120));
        }
        if (!res.destroyed && !res.writableEnded) {
          res.write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true }) + '\n');
          res.end();
        }
      });
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port }));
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
    '```mermaid',
    'flowchart LR',
    '  A[开始] --> B[结束]',
    '```',
    '',
    '![图](./img.png)',
    '',
  ].join('\n');
  await fs.promises.writeFile(mdPath, sample, 'utf8');

  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [mdPath] });

  const mock = await startMockOllama();
  saveConfig({
    provider: 'ollama',
    ollamaEndpoint: `http://127.0.0.1:${mock.port}`,
    model: 'mock:latest',
    targetLang: 'auto',
  });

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

    const mermaidDone = await waitFor(
      `!!document.querySelector('#preview .mermaid-block[data-state="done"] svg')`,
      10000
    );
    check('Mermaid 流程图渲染为 SVG', mermaidDone);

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

    /* --- translation --- */

    await js(`document.getElementById('translate-btn').click()`);
    const trStarted = await waitFor(`document.getElementById('translate-btn').textContent === '停止'`);
    check('点击翻译进入生成状态（按钮变停止）', trStarted);
    const gotPartial = await waitFor(`document.getElementById('translation-preview').textContent.length > 0`);
    check('译文流式出现内容', gotPartial);
    await js(`document.getElementById('translate-btn').click()`);
    const stopped = await waitFor(
      `document.getElementById('translate-btn').textContent === '翻译' && document.getElementById('translate-spinner').hidden`
    );
    check('再次点击可停止生成', stopped);
    const partialText = await js(`document.getElementById('translation-preview').textContent`);
    check('停止后保留部分译文', typeof partialText === 'string' && partialText.length > 0);

    await js(`document.getElementById('translate-btn').click()`);
    const trDone = await waitFor(
      `document.getElementById('translate-btn').textContent === '翻译' && document.getElementById('translate-spinner').hidden && document.getElementById('translation-preview').textContent.includes('Translated paragraph.')`,
      10000
    );
    check('完整译文生成并渲染', trDone);
    const trState = await js(`({
      activeTab: document.getElementById('tab-translation').classList.contains('active'),
      translationH1: (document.querySelector('#translation-preview h1') || {}).textContent || '',
      originalIntact: document.querySelector('#preview').textContent.includes('标题一'),
      staleHidden: document.getElementById('translation-banner').hidden,
    })`);
    check('自动切到译文 tab', trState.activeTab);
    check('译文 Markdown 渲染为标题', trState.translationH1 === 'Title One', trState.translationH1);
    check('原文预览未被改动', trState.originalIntact);
    check('未修改原文时无过期提示', trState.staleHidden);
    check('自动检测中文文档→译成英文（提示词含 English）', mock.state.prompts.some((p) => /English/.test(p)));

    const diskAfterTranslate = await fs.promises.readFile(mdPath, 'utf8');
    check('翻译不改动源文件', diskAfterTranslate === sample + '追加一行\n');

    await js(`window.__markpeekTest.insertAtEnd('更多内容\\n')`);
    const staleShown = await waitFor(`!document.getElementById('translation-banner').hidden`);
    check('编辑原文后显示译文过期提示', staleShown);
  } catch (err) {
    failed++;
    console.error('SMOKE ERROR', err);
  } finally {
    mock.server.close();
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
