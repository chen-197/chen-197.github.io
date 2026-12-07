const path = require('path');
const { readMarkdownDirectory, byUpdated } = require('./content');

// 部分插件新版本为 ESM 双包，做 default 兼容
const interop = (m) => m.default || m;
const MarkdownIt = interop(require('markdown-it'));
const anchor = interop(require('markdown-it-anchor'));
const toc = interop(require('markdown-it-toc-done-right'));
const highlightjs = interop(require('markdown-it-highlightjs'));

const { formatDate, toExcerpt } = require('../utils');

// 在文章正文 [[toc]] 处插入目录；标题自动带锚点 id
const md = new MarkdownIt({ html: true, linkify: true })
  .use(highlightjs)
  .use(anchor)
  .use(toc, { placeholder: '\\[\\[(?:toc|TOC)\\]\\]', containerClass: 'toc' });

/**
 * 摘要用的正文纯文本。
 * 代码块（fence / code_block）与原始 HTML 不计入；目录的内容由渲染器生成，
 * 对应的 token（tocOpen / tocBody / tocClose）本身是空的，天然被排除。
 * 同一个 inline 里的子节点直接相接（文字里已带原有空格），不同块之间才补空格。
 */
function tokensToText(tokens) {
  const blocks = [];
  for (const token of tokens) {
    if (token.type !== 'inline') continue;
    let text = '';
    for (const child of token.children || []) {
      if (child.type === 'text' || child.type === 'code_inline') text += child.content;
      else if (child.type === 'softbreak' || child.type === 'hardbreak') text += ' ';
    }
    if (text.trim()) blocks.push(text.trim());
  }
  return blocks.join(' ');
}

function renderDocument({ data, content, hasDate, ...metadata }) {
  const { date, updated, slug } = metadata;
  // 一次解析，同时拿到 token（供摘要取正文）与 HTML
  const env = {};
  const tokens = md.parse(content, env);
  const html = md.renderer.render(tokens, md.options, env);
  const year = formatDate(date, 'YYYY');
  const month = formatDate(date, 'MM');

  return {
    ...metadata,
    year,
    dateFormatted: formatDate(date),
    updatedFormatted: formatDate(updated),
    // 文章：/posts/2026/09/slug/ ；页面：/slug/
    url: hasDate ? `/posts/${year}/${month}/${slug}/` : `/${slug}/`,
    content: html,
    excerpt: data.description || toExcerpt(tokensToText(tokens)),
  };
}

/** 加载全部文章，按修改时间倒序（同日再按创建时间倒序）；drafts=true 时包含草稿 */
function loadPosts(contentDir, { drafts = false } = {}) {
  return readMarkdownDirectory(path.join(contentDir, 'posts'))
    .filter((p) => drafts || !p.draft)
    .sort(byUpdated)
    .map(renderDocument);
}

function loadPages(contentDir) {
  return readMarkdownDirectory(path.join(contentDir, 'pages')).map(renderDocument);
}

/** 解析一份 markdown 文本（供后台预览用） */
function renderMarkdown(text) {
  return md.render(text);
}

module.exports = { loadPosts, loadPages, renderMarkdown };
