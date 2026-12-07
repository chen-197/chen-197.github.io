const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const matter = require('gray-matter');

const DAY_MS = 24 * 60 * 60 * 1000;

function toList(value) {
  if (!value) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

function readMarkdown(filePath) {
  const { data, content } = matter(fs.readFileSync(filePath, 'utf8'));
  const file = path.basename(filePath);
  const stem = path.basename(file, '.md');
  const match = stem.match(/^(\d{4}-\d{2}-\d{2})-(.+)$/);
  const slug = match ? match[2] : stem;
  const fileDate = match ? new Date(match[1]) : null;
  const date = data.date ? new Date(data.date) : fileDate || fs.statSync(filePath).mtime;
  const updated = data.updated ? new Date(data.updated) : date;

  return {
    data,
    content,
    file,
    slug,
    hasDate: Boolean(data.date || fileDate),
    title: data.title || slug,
    date,
    updated,
    isUpdated: updated - date > DAY_MS,
    tags: toList(data.tags),
    categories: toList(data.categories),
    draft: Boolean(data.draft),
  };
}

function readMarkdownDirectory(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((file) => file.endsWith('.md'))
    .map((file) => readMarkdown(path.join(directory, file)));
}

function byUpdated(a, b) {
  return b.updated - a.updated || b.date - a.date;
}

function writeMarkdown(filePath, content, fields, { create = false } = {}) {
  if (create) {
    fs.writeFileSync(filePath, matter.stringify(content, fields), { flag: 'wx' });
    return;
  }

  const { data } = readMarkdown(filePath);
  const raw = matter.stringify(content, { ...data, ...fields });
  const stagedFile = path.join(path.dirname(filePath), `.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(stagedFile, raw, { flag: 'wx' });
    fs.renameSync(stagedFile, filePath);
  } finally {
    fs.rmSync(stagedFile, { force: true });
  }
}

module.exports = { readMarkdown, readMarkdownDirectory, byUpdated, writeMarkdown };
