const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const express = require('express');
const dayjs = require('dayjs');
const { build } = require('../src/core/generator');
const { readMarkdown, readMarkdownDirectory, byUpdated, writeMarkdown } = require('../src/core/content');
const { renderMarkdown } = require('../src/core/parser');
const { slugify } = require('../src/utils');

function createApp(config) {
  const postsDir = path.join(config.root, config.build.contentDir, 'posts');
  fs.mkdirSync(postsDir, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  const safeFile = (file) => {
    const base = path.basename(String(file || ''));
    if (!base.endsWith('.md') || base !== String(file)) throw new Error('非法文件名');
    return base;
  };

  const rebuild = async () => {
    try {
      const { posts } = await build(config);
      return { posts: posts.length };
    } catch (err) {
      console.error('[admin] 构建失败：', err.message);
      return { buildError: err.message };
    }
  };

  // 文章列表（含草稿）：按修改时间倒序，与站点列表同一套口径
  app.get('/api/posts', (req, res) => {
    const posts = readMarkdownDirectory(postsDir).sort(byUpdated).map((post) => ({
      ...editorMetadata(post),
      title: post.data.title || post.file,
    }));
    res.json(posts);
  });

  // 读取单篇原文
  app.get('/api/posts/:file', (req, res) => {
    try {
      const file = safeFile(req.params.file);
      const post = readMarkdown(path.join(postsDir, file));
      res.json({
        ...editorMetadata(post),
        title: post.data.title || '',
        updated: post.data.updated ? formatDate(post.updated) : '',
        content: post.content,
      });
    } catch (err) {
      res.status(404).json({ error: '文章不存在：' + err.message });
    }
  });

  // 保存（新建或更新），随后重建
  app.post('/api/posts', async (req, res) => {
    try {
      const { file, title, date, updated, tags, categories, draft, content } = req.body || {};
      if (!title || !title.trim()) return res.status(400).json({ error: '标题不能为空' });

      const publishedAt = dayjs(date || undefined);
      const manualUpdate = updated && String(updated).trim();
      const updatedAt = manualUpdate ? dayjs(manualUpdate) : file ? dayjs() : publishedAt;
      if (!publishedAt.isValid() || !updatedAt.isValid()) {
        return res.status(400).json({ error: '日期或更新时间格式不正确' });
      }

      const stem = `${publishedAt.format('YYYY-MM-DD')}-${slugify(title) || 'untitled'}`;
      let target = file ? safeFile(file) : `${stem}.md`;

      // 新建时避免覆盖同名文件
      if (!file) {
        let i = 1;
        while (fs.existsSync(path.join(postsDir, target))) {
          target = `${stem}-${i++}.md`;
        }
      }

      const data = {
        title: title.trim(),
        date: formatDate(publishedAt),
        updated: formatDate(updatedAt),
        tags: [].concat(tags || []),
        categories: [].concat(categories || []),
        draft: !!draft,
      };
      writeMarkdown(path.join(postsDir, target), content || '', data, { create: !file });

      res.json({ file: target, ...await rebuild() });
    } catch (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ error: '文章已不存在' });
      res.status(500).json({ error: err.message });
    }
  });

  // 删除，随后重建
  app.delete('/api/posts/:file', async (req, res) => {
    try {
      const file = safeFile(req.params.file);
      fs.rmSync(path.join(postsDir, file));
      res.json({ ok: true, ...await rebuild() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Markdown 预览（与正式构建同一渲染管线）
  app.post('/api/preview', (req, res) => {
    res.json({ html: renderMarkdown((req.body && req.body.content) || '') });
  });

  return app;
}

function editorMetadata({ file, date, updated, isUpdated, tags, categories, draft }) {
  return { file, date: formatDate(date), updated: formatDate(updated), isUpdated, tags, categories, draft };
}

function formatDate(value) {
  return dayjs(value).format('YYYY-MM-DD HH:mm');
}

// 后台只监听本机回环地址，不随站点部署。
function start(config) {
  const app = createApp(config);
  const port = (config.admin && config.admin.port) || 3100;
  app.listen(port, '127.0.0.1', () => {
    console.log(`[admin] 后台管理：http://localhost:${port}`);
    console.log('[admin] 仅监听本机回环地址；写完文章记得 git commit 保存历史');
    const url = `http://localhost:${port}`;
    const opener = process.platform === 'win32' ? `start "" "${url}"` : `open "${url}"`;
    exec(opener, () => {});
  });
}

module.exports = { createApp, start };
