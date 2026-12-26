import { EditorView, keymap, drawSelection, dropCursor, highlightSpecialChars, placeholder } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle, indentOnInput } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { renderMarkdown } from './markdown.js';
import { scheduleMermaid } from './mermaid.js';
import { initTranslation } from './translation.js';
import './styles.css';

const api = window.markpeek;

const el = (id) => document.getElementById(id);
const editorPane = el('editor-pane');
const previewEl = el('preview');
const emptyState = el('empty-state');
const docNameEl = el('doc-name');
const dirtyBadge = el('dirty-badge');
const openBtn = el('open-btn');
const saveBtn = el('save-btn');
const emptyOpenBtn = el('empty-open-btn');

let filePath = null;
let savedContent = '';
let dirty = false;
let translator = null;

const mdHighlight = HighlightStyle.define([
  { tag: [tags.heading, tags.heading4, tags.heading5, tags.heading6], color: 'var(--syn-heading)', fontWeight: '700' },
  { tag: tags.heading1, color: 'var(--syn-heading)', fontWeight: '700', fontSize: '1.6em' },
  { tag: tags.heading2, color: 'var(--syn-heading)', fontWeight: '700', fontSize: '1.4em' },
  { tag: tags.heading3, color: 'var(--syn-heading)', fontWeight: '700', fontSize: '1.2em' },
  { tag: tags.strong, color: 'var(--syn-strong)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--syn-link)' },
  { tag: tags.url, color: 'var(--syn-link)' },
  { tag: tags.quote, color: 'var(--syn-quote)', fontStyle: 'italic' },
  { tag: tags.monospace, color: 'var(--syn-code)' },
  { tag: tags.contentSeparator, color: 'var(--syn-meta)' },
  { tag: [tags.meta, tags.processingInstruction], color: 'var(--syn-meta)' },
  { tag: tags.comment, color: 'var(--syn-quote)', fontStyle: 'italic' },
]);

const editorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--editor-bg)', color: 'var(--text)', fontSize: '15px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.75', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '18px 22px 60px' },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--selection)' },
  '.cm-placeholder': { color: 'var(--text-muted)' },
});

const view = new EditorView({
  parent: editorPane,
  state: EditorState.create({
    doc: '',
    extensions: [
      history(),
      drawSelection(),
      dropCursor(),
      highlightSpecialChars(),
      indentOnInput(),
      EditorView.lineWrapping,
      markdown({ base: markdownLanguage }),
      syntaxHighlighting(mdHighlight),
      placeholder('在此输入 Markdown…'),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      editorTheme,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onDocChanged();
      }),
    ],
  }),
});

translator = initTranslation({
  getSource: () => view.state.doc.toString(),
  getFilePath: () => filePath,
});

function onDocChanged() {
  const content = view.state.doc.toString();
  setDirty(content !== savedContent);
  renderPreview(content);
  if (translator) translator.onSourceChanged();
}

function renderPreview(content) {
  previewEl.innerHTML = renderMarkdown(content, filePath);
  scheduleMermaid(previewEl);
}

function baseName(p) {
  return p ? p.split(/[\\/]/).pop() : '';
}

function setDirty(flag) {
  dirty = flag;
  updateUi();
  api.reportState({ dirty, filePath });
}

function updateUi() {
  const name = baseName(filePath);
  document.title = filePath ? `${dirty ? '●' : ''}${name} — MarkPeek` : 'MarkPeek';
  docNameEl.textContent = name;
  dirtyBadge.hidden = !dirty;
  saveBtn.disabled = !filePath;
  emptyState.classList.toggle('hidden', !!filePath);
  if (translator) translator.refresh();
}

function loadDocument(path, content) {
  if (translator) translator.reset();
  filePath = path;
  savedContent = content;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } });
  setDirty(false);
  renderPreview(content);
}

async function saveCurrent() {
  if (!filePath) return false;
  const content = view.state.doc.toString();
  const res = await api.saveFile({ path: filePath, content });
  if (!res || !res.ok) return false;
  savedContent = content;
  setDirty(view.state.doc.toString() !== savedContent);
  return true;
}

/*
* openFronDialog->confirmDiscard
* */
/*
* 在打开新文件之前，先处理"当前文档有未保存修改"的问题。
* */
async function confirmDiscard() {
  if (!dirty) return true;  //未改动之前打开的文件
  const choice = await api.confirmUnsaved();  //
  if (choice === 'cancel') return false;
  if (choice === 'save') return await saveCurrent();
  return true;
}
/*
* 点击打开后触发
* */
async function openFromDialog() {
  if (!(await confirmDiscard())) return;
  const res = await api.openDialog();
  if (!res || res.canceled) return;
  loadDocument(res.path, res.content);
}

async function openPath(path) {
  if (!path) return;
  if (!(await confirmDiscard())) return;
  const res = await api.readFile(path);
  if (!res || res.canceled) return;
  loadDocument(res.path, res.content);
}

openBtn.addEventListener('click', openFromDialog);
emptyOpenBtn.addEventListener('click', openFromDialog);
saveBtn.addEventListener('click', saveCurrent);

api.onMenuOpen(openFromDialog);
api.onMenuSave(saveCurrent);
api.onRequestContent(() => api.sendContent(view.state.doc.toString()));

el('preview-scroll').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href') || '';
  if (href.startsWith('#')) {
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {}
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (/^https?:\/\//i.test(href)) api.openExternal(href);
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('drag-over');
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) document.body.classList.remove('drag-over');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('drag-over');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!file) return;
  const p = api.getPathForFile(file);
  if (p) openPath(p);
});

if (api.isSmoke) {
  window.__markpeekTest = {
    getContent: () => view.state.doc.toString(),
    insertAtEnd: (s) => view.dispatch({ changes: { from: view.state.doc.length, insert: s } }),
  };
}

updateUi();
api.reportState({ dirty: false, filePath: null });
