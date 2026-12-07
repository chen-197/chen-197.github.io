const path = require('path');
const { build } = require('./generator');
const { debounce } = require('../utils');

/**
 * 本地预览：从独立目录提供含草稿的站点，监听内容和主题变化自动重建。
 * 页面里的 livereload 脚本轮询 /__version，版本变化即刷新浏览器。
 */
async function serve(config) {
  const express = require('express');
  const { watch } = await import('chokidar');

  const outputDir = config.dev?.outputDir || '.blog-preview';
  const previewDir = path.join(config.root, outputDir);
  const productionDir = path.join(config.root, config.build.outputDir);
  if (containsPath(previewDir, productionDir) || containsPath(productionDir, previewDir)) {
    throw new Error('预览目录和正式输出目录不能重叠');
  }
  const previewConfig = { ...config, build: { ...config.build, outputDir } };

  let version = 0;
  const rebuild = async () => {
    try {
      const { posts } = await build(previewConfig, { dev: true, drafts: true });
      version++;
      console.log(`[serve] 构建完成（${posts.length} 篇文章，v${version}）`);
    } catch (err) {
      console.error('[serve] 构建失败：', err.message);
    }
  };

  await rebuild();

  const app = express();
  app.get('/__version', (req, res) => res.json({ version }));
  app.use(express.static(previewDir));

  const port = config.dev?.port ?? 3000;
  const server = app.listen(port, () => {
    console.log(`[serve] 预览地址：http://localhost:${server.address().port}`);
    console.log('[serve] 监听 content/ 与 themes/ 变化，保存即自动刷新');
  });

  const targets = [
    path.join(config.root, config.build.contentDir),
    path.join(config.root, 'themes', config.build.theme),
    path.join(config.root, 'blog.config.js'),
  ];
  const watcher = watch(targets, { ignoreInitial: true }).on('all', debounce(rebuild, 200));
  return { server, watcher };
}

function containsPath(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

module.exports = { serve };
