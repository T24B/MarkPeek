import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import hljs from 'highlight.js/lib/common';

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  highlight(str, lang) {
    const language = (lang || '').trim().split(/\s+/)[0];
    let body;
    if (language && hljs.getLanguage(language)) {
      try {
        body = hljs.highlight(str, { language, ignoreIllegals: true }).value;
      } catch {
        body = escapeHtml(str);
      }
    } else {
      body = escapeHtml(str);
    }
    const cls = language ? ` class="language-${escapeAttr(language)}"` : '';
    return `<pre class="hljs"><code${cls}>${body}</code></pre>`;
  },
}).use(taskLists, { enabled: true });

function headingSlug(token) {
  if (!token || !token.children) return '';
  const text = token.children
    .filter((c) => c.type === 'text' || c.type === 'code_inline')
    .map((c) => c.content)
    .join('');
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
  const base = headingSlug(tokens[idx + 1]) || 'section';
  const counts = (env.slugCounts = env.slugCounts || {});
  const n = counts[base] || 0;
  counts[base] = n + 1;
  tokens[idx].attrSet('id', n ? `${base}-${n}` : base);
  return self.renderToken(tokens, idx, options);
};

const defaultFence = md.renderer.rules.fence;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const language = (token.info || '').trim().split(/\s+/)[0].toLowerCase();
  if (language === 'mermaid') {
    return (
      '<div class="mermaid-block">' +
      `<pre class="mermaid-source"><code>${escapeHtml(token.content)}</code></pre>` +
      '<div class="mermaid-output"></div>' +
      '</div>\n'
    );
  }
  return defaultFence(tokens, idx, options, env, self);
};

export function renderMarkdown(src, filePath) {
  const env = {};
  const tokens = md.parse(src, env);
  if (filePath) resolveImages(tokens, filePath);
  return md.renderer.render(tokens, md.options, env);
}

function resolveImages(tokens, filePath) {
  for (const t of tokens) {
    if (t.type !== 'inline' || !t.children) continue;
    for (const c of t.children) {
      if (c.type !== 'image' || !c.attrs) continue;
      const i = c.attrIndex('src');
      if (i < 0) continue;
      c.attrs[i][1] = resolveSrc(c.attrs[i][1], filePath);
    }
  }
}

function resolveSrc(src, filePath) {
  if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return src;
  const norm = filePath.replace(/\\/g, '/');
  const dir = norm.slice(0, norm.lastIndexOf('/') + 1);
  try {
    return new URL(src.replace(/\\/g, '/'), `file:///${dir}`).href;
  } catch {
    return src;
  }
}
