import { renderMarkdown } from './markdown.js';
import { scheduleMermaid } from './mermaid.js';

const el = (id) => document.getElementById(id);
const api = window.markpeek;

const RECOMMENDED_SMALL_MODEL = 'qwen2.5:1.5b';

const PULL_STATUS_LABELS = {
  'pulling manifest': '拉取模型清单',
  downloading: '下载中',
  'verifying sha256 digest': '校验中',
  'writing manifest': '写入清单',
  success: '完成',
};

let toastTimer = null;
function toast(text) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.hidden = true;
  }, 2600);
}

export function initTranslation({ getSource, getFilePath }) {
  const tabOriginal = el('tab-original');
  const tabTranslation = el('tab-translation');
  const originalView = el('original-view');
  const translationView = el('translation-view');
  const translationPreview = el('translation-preview');
  const translationEmpty = el('translation-empty');
  const banner = el('translation-banner');
  const retranslateBtn = el('retranslate-btn');
  const translationError = el('translation-error');
  const errorText = el('error-text');
  const retryBtn = el('retry-translate-btn');
  const translateBtn = el('translate-btn');
  const spinner = el('translate-spinner');
  const langSelect = el('lang-select');
  const settingsBtn = el('settings-btn');
  const modalOverlay = el('modal-overlay');
  const modalTitle = el('modal-title');
  const modalBody = el('modal-body');
  const modalActions = el('modal-actions');

  let config = null;
  let translation = { text: '', snapshot: '', status: 'idle', error: null, id: null, stale: false };
  let preparing = false;
  let uiTimer = null;

  function switchTab(tab) {
    tabOriginal.classList.toggle('active', tab === 'original');
    tabTranslation.classList.toggle('active', tab === 'translation');
    originalView.hidden = tab !== 'original';
    translationView.hidden = tab !== 'translation';
  }

  function updateUi() {
    const running = translation.status === 'running';
    translateBtn.textContent = running ? '停止' : '翻译';
    translateBtn.disabled = preparing || (!getFilePath() && !running);
    spinner.hidden = !running;
    translationPreview.innerHTML = translation.text ? renderMarkdown(translation.text, getFilePath()) : '';
    if (translation.text) scheduleMermaid(translationPreview);
    translationEmpty.hidden = !(translation.status === 'idle' || (translation.status === 'done' && !translation.text));
    translationError.hidden = translation.status !== 'error';
    if (translation.error) errorText.textContent = translation.error;
    banner.hidden = !(translation.stale && translation.text && !running);
  }

  function scheduleUi() {
    if (uiTimer) return;
    uiTimer = setTimeout(() => {
      uiTimer = null;
      updateUi();
    }, 60);
  }

  /* ---------- modal helpers ---------- */

  function openModalEl(title) {
    modalOverlay.hidden = false;
    modalTitle.textContent = title;
    modalBody.innerHTML = '';
    modalActions.innerHTML = '';
  }

  function closeModal() {
    modalOverlay.hidden = true;
    modalBody.innerHTML = '';
    modalActions.innerHTML = '';
  }

  function addButton(label, opts = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (opts.primary) b.classList.add('primary');
    b.addEventListener('click', opts.onClick);
    modalActions.appendChild(b);
    return b;
  }

  function confirmModal(title, body, confirmLabel = '确定', cancelLabel = '取消') {
    return new Promise((resolve) => {
      openModalEl(title);
      const p = document.createElement('p');
      p.textContent = body;
      modalBody.appendChild(p);
      addButton(confirmLabel, {
        primary: true,
        onClick: () => {
          closeModal();
          resolve(true);
        },
      });
      addButton(cancelLabel, {
        onClick: () => {
          closeModal();
          resolve(false);
        },
      });
    });
  }

  function chooseModelModal(models, current) {
    return new Promise((resolve) => {
      openModalEl('选择翻译模型');
      const p = document.createElement('p');
      p.textContent = '选择用于翻译的本机模型：';
      modalBody.appendChild(p);
      const select = document.createElement('select');
      for (const name of models) {
        const o = document.createElement('option');
        o.value = name;
        o.textContent = name;
        select.appendChild(o);
      }
      if (current && models.includes(current)) select.value = current;
      modalBody.appendChild(select);
      addButton('确定', {
        primary: true,
        onClick: () => {
          const v = select.value;
          closeModal();
          resolve(v || null);
        },
      });
      addButton('取消', {
        onClick: () => {
          closeModal();
          resolve(null);
        },
      });
    });
  }

  function ollamaMissingModal(message) {
    return new Promise((resolve) => {
      openModalEl('未检测到 Ollama');
      const p1 = document.createElement('p');
      p1.textContent = `无法连接到 Ollama 服务${message ? '（' + message + '）' : ''}。Ollama 可以免费离线翻译当前文档。`;
      modalBody.appendChild(p1);
      const p2 = document.createElement('p');
      p2.className = 'hint';
      p2.textContent =
        '「下载并安装 Ollama」会下载官方安装包并启动安装向导；官方源不可用时自动改用 ghproxy.net 镜像下载。不会在后台自动下载。';
      modalBody.appendChild(p2);
      addButton('下载并安装 Ollama', {
        primary: true,
        onClick: () => {
          closeModal();
          resolve('install');
        },
      });
      addButton('我已装好，重试检测', {
        onClick: () => {
          closeModal();
          resolve('retry');
        },
      });
      addButton('设置', {
        onClick: () => {
          closeModal();
          resolve('settings');
        },
      });
      addButton('取消', {
        onClick: () => {
          closeModal();
          resolve('cancel');
        },
      });
    });
  }

  function showManualInstallModal(error) {
    openModalEl('下载失败');
    const p = document.createElement('p');
    p.textContent = `自动下载 Ollama 安装包失败${error ? '：' + error : ''}。可以手动下载安装：`;
    modalBody.appendChild(p);
    const u1 = document.createElement('p');
    u1.className = 'hint link';
    u1.textContent = '官网：https://ollama.com/download/windows';
    const u2 = document.createElement('p');
    u2.className = 'hint link';
    u2.textContent =
      '镜像：https://ghproxy.net/https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe';
    modalBody.append(u1, u2);
    addButton('关闭', { primary: true, onClick: closeModal });
  }

  function runInstallerModal() {
    return new Promise((resolve) => {
      openModalEl('下载 Ollama 安装包');
      const statusP = document.createElement('p');
      statusP.textContent = '正在连接下载源…';
      modalBody.appendChild(statusP);
      const progress = document.createElement('div');
      progress.className = 'progress';
      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      progress.appendChild(bar);
      progress.hidden = true;
      modalBody.appendChild(progress);
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = '官方源（ollama.com）不可用时将自动改用 ghproxy.net 镜像下载。';
      modalBody.appendChild(hint);

      const mb = (n) => (n / 1048576).toFixed(1);
      let settled = false;
      api.onInstallProgress((d) => {
        if (settled) return;
        if (d.stage === 'connecting') {
          statusP.textContent = d.source === 0 ? '正在连接官方下载源…' : '官方源不可用，正在连接 ghproxy.net 镜像…';
        } else if (d.stage === 'downloading') {
          progress.hidden = false;
          if (d.total) {
            const pct = Math.min(100, Math.round((d.received / d.total) * 100));
            bar.style.width = pct + '%';
            statusP.textContent = `正在下载：${mb(d.received)} / ${mb(d.total)} MB（${pct}%）` + (d.source === 1 ? ' · ghproxy.net 镜像' : '');
          } else {
            statusP.textContent = `正在下载：${mb(d.received)} MB` + (d.source === 1 ? ' · ghproxy.net 镜像' : '');
          }
        } else if (d.stage === 'launching') {
          statusP.textContent = '下载完成，正在启动安装向导…';
        }
      });
      addButton('取消下载', { onClick: () => api.cancelInstall() });

      api.installOllama().then((res) => {
        settled = true;
        api.offInstallProgress();
        closeModal();
        if (res && res.ok) {
          resolve(true);
          return;
        }
        if (!res || !res.aborted) showManualInstallModal(res && res.error);
        resolve(false);
      });
    });
  }

  function runPullModal(model) {
    return new Promise((resolve) => {
      openModalEl('下载翻译模型');
      const p = document.createElement('p');
      p.textContent = `正在下载模型 ${model}…`;
      modalBody.appendChild(p);
      const progress = document.createElement('div');
      progress.className = 'progress';
      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      progress.appendChild(bar);
      progress.hidden = true;
      modalBody.appendChild(progress);

      const mb = (n) => (n / 1048576).toFixed(1);
      let settled = false;
      api.onPullProgress((d) => {
        if (settled) return;
        if (d.total > 0) {
          progress.hidden = false;
          const pct = Math.min(100, Math.round((d.completed / d.total) * 100));
          bar.style.width = pct + '%';
          p.textContent = `正在下载 ${model}：${mb(d.completed)} / ${mb(d.total)} MB（${pct}%）`;
        } else if (d.status) {
          p.textContent = `模型 ${model}：${PULL_STATUS_LABELS[d.status] || d.status}`;
        }
      });
      addButton('取消下载', { onClick: () => api.cancelPull() });

      api.pullModel(model).then((res) => {
        settled = true;
        api.offPullProgress();
        closeModal();
        if (res && res.ok) {
          resolve(true);
          return;
        }
        if (res && !res.aborted) toast('模型下载失败：' + (res.error || '未知错误'));
        resolve(false);
      });
    });
  }

  function openSettingsModal() {
    return new Promise(async (resolve) => {
      const cfg = await api.getConfig();
      openModalEl('设置');
      modalBody.innerHTML = `
        <label class="field"><span>接口类型</span>
          <select id="set-provider">
            <option value="ollama">Ollama（本地 / 自建）</option>
            <option value="openai">OpenAI 兼容 API</option>
          </select>
        </label>
        <label class="field" id="set-ollama-endpoint-row"><span>Ollama 端点</span>
          <input id="set-ollama-endpoint" type="text" placeholder="http://127.0.0.1:11434" spellcheck="false">
        </label>
        <label class="field" id="set-openai-endpoint-row"><span>OpenAI 兼容端点</span>
          <input id="set-openai-endpoint" type="text" placeholder="https://api.deepseek.com/v1" spellcheck="false">
        </label>
        <label class="field"><span>API Key（可留空）</span>
          <input id="set-apikey" type="password" placeholder="Ollama 模式一般留空" spellcheck="false">
        </label>
        <label class="field"><span>模型</span>
          <div class="model-row">
            <input id="set-model" type="text" placeholder="例如 qwen3:8b 或 deepseek-chat" spellcheck="false">
            <button id="set-fetch-models" type="button">拉取列表</button>
          </div>
          <select id="set-model-select" hidden></select>
        </label>
        <p class="hint">配置以明文保存在本机用户数据目录的 config.json 中，API Key 只会发送到上面填写的端点。</p>
        <p class="hint" id="set-fetch-status"></p>
      `;

      const providerSel = el('set-provider');
      const ollamaEndpointInput = el('set-ollama-endpoint');
      const openaiEndpointInput = el('set-openai-endpoint');
      const apiKeyInput = el('set-apikey');
      const modelInput = el('set-model');
      const modelSelect = el('set-model-select');
      const fetchBtn = el('set-fetch-models');
      const fetchStatus = el('set-fetch-status');

      providerSel.value = cfg.provider;
      ollamaEndpointInput.value = cfg.ollamaEndpoint;
      openaiEndpointInput.value = cfg.openaiEndpoint;
      apiKeyInput.value = cfg.apiKey;
      modelInput.value = cfg.model;

      const syncRows = () => {
        el('set-ollama-endpoint-row').hidden = providerSel.value !== 'ollama';
        el('set-openai-endpoint-row').hidden = providerSel.value !== 'openai';
      };
      syncRows();
      providerSel.addEventListener('change', () => {
        syncRows();
        modelSelect.hidden = true;
        fetchStatus.textContent = '';
      });

      fetchBtn.addEventListener('click', async () => {
        fetchStatus.textContent = '正在获取模型列表…';
        const res = await api.listModels({
          provider: providerSel.value,
          ollamaEndpoint: ollamaEndpointInput.value,
          openaiEndpoint: openaiEndpointInput.value,
          apiKey: apiKeyInput.value,
        });
        if (res && res.ok && res.models && res.models.length) {
          modelSelect.innerHTML = '';
          for (const name of res.models) {
            const o = document.createElement('option');
            o.value = name;
            o.textContent = name;
            modelSelect.appendChild(o);
          }
          if (modelInput.value && res.models.includes(modelInput.value)) modelSelect.value = modelInput.value;
          modelSelect.hidden = false;
          fetchStatus.textContent = `已获取 ${res.models.length} 个模型`;
        } else {
          modelSelect.hidden = true;
          fetchStatus.textContent = `获取模型列表失败${res && res.message ? '：' + res.message : ''}（可直接手动填写模型名）`;
        }
      });
      modelSelect.addEventListener('change', () => {
        modelInput.value = modelSelect.value;
      });

      addButton('保存', {
        primary: true,
        onClick: async () => {
          const updated = await api.setConfig({
            provider: providerSel.value,
            ollamaEndpoint: ollamaEndpointInput.value,
            openaiEndpoint: openaiEndpointInput.value,
            apiKey: apiKeyInput.value,
            model: modelInput.value,
          });
          config = updated;
          closeModal();
          resolve(updated);
        },
      });
      addButton('取消', {
        onClick: () => {
          closeModal();
          resolve(null);
        },
      });
    });
  }

  /* ---------- translate readiness flow ---------- */

  async function ensureTranslatorReady() {
    for (let attempts = 0; attempts < 30; attempts++) {
      config = await api.getConfig();
      if (config.provider === 'openai') {
        if (!config.openaiEndpoint || !config.apiKey || !config.model) {
          toast('请先在设置中填写 OpenAI 兼容接口的端点、API Key 和模型');
          const saved = await openSettingsModal();
          if (!saved) return null;
          continue;
        }
        return config;
      }
      const check = await api.checkTranslator();
      if (!check.ok) {
        const choice = await ollamaMissingModal(check.message);
        if (choice === 'install') {
          const ok = await runInstallerModal();
          if (!ok) return null;
          const retry = await confirmModal(
            '安装 Ollama',
            '安装向导已启动。完成安装后请点击「重试检测」；如果 Ollama 尚未运行，请先启动它。',
            '重试检测',
            '取消'
          );
          if (!retry) return null;
          continue;
        }
        if (choice === 'retry') continue;
        if (choice === 'settings') {
          const saved = await openSettingsModal();
          if (!saved) return null;
          continue;
        }
        return null;
      }
      const models = check.models || [];
      if (models.length === 0) {
        const agreed = await confirmModal(
          '未安装模型',
          `Ollama 中还没有可用模型。是否下载推荐小模型 ${RECOMMENDED_SMALL_MODEL}（约 1GB，用于离线翻译）？`,
          '下载',
          '取消'
        );
        if (!agreed) return null;
        const ok = await runPullModal(RECOMMENDED_SMALL_MODEL);
        if (!ok) return null;
        config = await api.setConfig({ model: RECOMMENDED_SMALL_MODEL });
        return config;
      }
      if (!config.model || !models.includes(config.model)) {
        const picked = await chooseModelModal(models, config.model);
        if (!picked) return null;
        config = await api.setConfig({ model: picked });
      }
      return config;
    }
    return null;
  }

  function resolveTarget(cfg, source) {
    if (cfg.targetLang && cfg.targetLang !== 'auto') return cfg.targetLang;
    const cjk = (source.match(/[一-鿿]/g) || []).length;
    const latin = (source.match(/[A-Za-z]/g) || []).length;
    return cjk > latin * 0.3 ? 'en' : 'zh';
  }

  function stopTranslate() {
    if (translation.id) api.translateStop(translation.id);
  }

  async function handleTranslateClick() {
    if (translation.status === 'running') {
      stopTranslate();
      return;
    }
    if (preparing || !getFilePath()) return;
    if (!getSource().trim()) {
      toast('文档内容为空，无法翻译');
      return;
    }
    preparing = true;
    updateUi();
    let cfg = null;
    try {
      cfg = await ensureTranslatorReady();
    } catch (err) {
      toast('准备翻译失败：' + ((err && err.message) || err));
    } finally {
      preparing = false;
    }
    if (!cfg) {
      updateUi();
      return;
    }
    const src = getSource();
    if (!src.trim()) {
      toast('文档内容为空，无法翻译');
      updateUi();
      return;
    }
    const id = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    translation = { text: '', snapshot: src, status: 'running', error: null, id, stale: false };
    updateUi();
    switchTab('translation');
    api.translateStart({ id, source: src, targetLang: resolveTarget(cfg, src) }).catch(() => {});
  }

  api.onTranslateChunk((d) => {
    if (!translation.id || d.id !== translation.id) return;
    translation.text += d.text;
    scheduleUi();
  });

  api.onTranslateDone((d) => {
    if (!translation.id || d.id !== translation.id) return;
    if (uiTimer) {
      clearTimeout(uiTimer);
      uiTimer = null;
    }
    translation.id = null;
    if (d.error) {
      translation.status = 'error';
      translation.error = d.error;
    } else if (d.aborted) {
      translation.status = translation.text ? 'done' : 'idle';
      translation.error = null;
    } else {
      translation.status = 'done';
      translation.error = null;
    }
    if (translation.text && getSource() !== translation.snapshot) translation.stale = true;
    updateUi();
  });

  function reset() {
    if (translation.status === 'running') stopTranslate();
    if (uiTimer) {
      clearTimeout(uiTimer);
      uiTimer = null;
    }
    translation = { text: '', snapshot: '', status: 'idle', error: null, id: null, stale: false };
    switchTab('original');
    updateUi();
  }

  function onSourceChanged() {
    if (!translation.text || translation.status === 'running') return;
    const stale = getSource() !== translation.snapshot;
    if (stale !== translation.stale) {
      translation.stale = stale;
      updateUi();
    }
  }

  tabOriginal.addEventListener('click', () => switchTab('original'));
  tabTranslation.addEventListener('click', () => switchTab('translation'));
  translateBtn.addEventListener('click', handleTranslateClick);
  retranslateBtn.addEventListener('click', handleTranslateClick);
  retryBtn.addEventListener('click', handleTranslateClick);
  langSelect.addEventListener('change', async () => {
    config = await api.setConfig({ targetLang: langSelect.value });
  });
  settingsBtn.addEventListener('click', async () => {
    const updated = await openSettingsModal();
    if (updated) toast('设置已保存');
  });

  (async () => {
    try {
      config = await api.getConfig();
      langSelect.value = config.targetLang || 'auto';
    } catch {}
    updateUi();
  })();

  return {
    refresh: updateUi,
    reset,
    onSourceChanged,
  };
}
