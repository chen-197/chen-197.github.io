const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const matter = require('gray-matter');
const { createApp } = require('../admin/server');
const siteConfig = require('../blog.config');
const { build } = require('../src/core/generator');
const { replaceOutput } = require('../src/core/output');
const { serve } = require('../src/core/watcher');

const article = '2026-09-15-example.md';
const draftArticle = '2026-09-16-draft.md';

function removeFixture(root) {
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
  return fs.rm(root, { recursive: true, force: true });
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'blog-test-'));
  const cleanup = [];
  t.after(async () => {
    try {
      for (const close of cleanup) await close();
    } finally {
      await removeFixture(root);
    }
  });

  const config = {
    ...siteConfig,
    root,
    build: { ...siteConfig.build, theme: 'blossom' },
    dev: { ...siteConfig.dev, port: 0 },
  };
  const postsDir = path.join(root, config.build.contentDir, 'posts');
  await fs.mkdir(postsDir, { recursive: true });
  const theme = path.join('themes', config.build.theme);
  await fs.cp(path.join(__dirname, '..', theme), path.join(root, theme), { recursive: true });
  const file = path.join(postsDir, article);
  await fs.writeFile(file, matter.stringify('Published content', {
    title: 'Published example',
    date: '2026-09-15 12:00',
    description: 'Handwritten summary',
    custom: { images: ['one.png'], enabled: false },
  }));
  return { config, postsDir, file, cleanup };
}

async function baseUrl(server) {
  if (!server.listening) await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function closeServer(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test('preview serves drafts and reloads them without changing production', { timeout: 10_000 }, async (t) => {
  const { config, postsDir, cleanup } = await fixture(t);
  const draft = path.join(postsDir, draftArticle);
  const writeDraft = (title) => fs.writeFile(draft, matter.stringify('Draft content', { title, draft: true }));
  await writeDraft('Private first draft');
  await build(config);
  const production = path.join(config.root, config.build.outputDir, 'index.html');
  const initialProduction = await fs.readFile(production, 'utf8');
  assert.doesNotMatch(initialProduction, /Private first draft|__version/);

  const { server, watcher } = await serve(config);
  cleanup.push(() => watcher.close(), () => closeServer(server));
  const ready = once(watcher, 'ready');
  const url = await baseUrl(server);
  await ready;
  const preview = await fetch(url).then((response) => response.text());
  assert.match(preview, /Private first draft/);
  assert.match(preview, /__version/);

  await writeDraft('Private revised draft');
  const deadline = Date.now() + 5000;
  let version;
  do {
    await delay(50);
    ({ version } = await fetch(`${url}/__version`).then((response) => response.json()));
  } while (version === 1 && Date.now() < deadline);
  assert.equal(version, 2);
  assert.match(await fetch(url).then((response) => response.text()), /Private revised draft/);
  assert.equal(await fs.readFile(production, 'utf8'), initialProduction);
});

test('admin preserves custom metadata and reports a failed build after saving', async (t) => {
  const { config, file, cleanup } = await fixture(t);
  const server = createApp(config).listen(0, '127.0.0.1');
  cleanup.push(() => closeServer(server));
  const url = await baseUrl(server);
  const savePost = async (title) => {
    const res = await fetch(`${url}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: article, title, date: '2026-09-15 12:00', content: 'Revised content' }),
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  assert.deepEqual(await savePost('Revised example'), { file: article, posts: 1 });
  const saved = matter(await fs.readFile(file, 'utf8'));
  assert.equal(saved.data.description, 'Handwritten summary');
  assert.deepEqual(saved.data.custom, { images: ['one.png'], enabled: false });
  assert.match(saved.content, /Revised content/);
  const index = path.join(config.root, config.build.outputDir, 'index.html');
  const lastGood = await fs.readFile(index, 'utf8');
  assert.match(lastGood, /Handwritten summary/);

  const templates = path.join(config.root, 'themes', config.build.theme, 'templates');
  await fs.writeFile(path.join(templates, 'archives.ejs'), '<% throw new Error("broken template") %>');
  const failed = await savePost('Saved with a broken template');
  assert.equal(failed.file, article);
  assert.match(failed.buildError, /broken template/);
  assert.equal(matter(await fs.readFile(file, 'utf8')).data.title, 'Saved with a broken template');
  assert.equal(await fs.readFile(index, 'utf8'), lastGood);
});

test('builds to the same directory run in sequence', async (t) => {
  const { config } = await fixture(t);
  const output = path.join(config.root, config.build.outputDir);
  const events = new EventEmitter();
  const firstStarted = once(events, 'started');
  const calls = [];
  const first = replaceOutput(output, async (staging) => {
    calls.push('first started');
    events.emit('started');
    await delay(200);
    await fs.writeFile(path.join(staging, 'first'), 'first');
    calls.push('first finished');
  });
  await firstStarted;
  const second = replaceOutput(output, async (staging) => {
    calls.push('second started');
    assert.equal(await fs.readFile(path.join(output, 'first'), 'utf8'), 'first');
    await fs.writeFile(path.join(staging, 'second'), 'second');
  });
  await Promise.all([first, second]);
  assert.deepEqual(calls, ['first started', 'first finished', 'second started']);
  assert.deepEqual(await fs.readdir(output), ['second']);
});
