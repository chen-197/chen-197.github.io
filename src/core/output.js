const fs = require('fs');
const path = require('path');
const lockfile = require('proper-lockfile');

// Lock the workspace beside the output, since the output itself is replaced.
async function replaceOutput(outputDir, generate) {
  outputDir = path.resolve(outputDir);
  const name = path.basename(outputDir);
  if (!name) throw new Error('输出目录不能是磁盘根目录');

  const workDir = path.join(path.dirname(outputDir), `.${name}.build`);
  const stagingDir = path.join(workDir, 'next');
  const previousDir = path.join(workDir, 'previous');
  await fs.promises.mkdir(workDir, { recursive: true });
  const release = await lockfile.lock(workDir, {
    lockfilePath: path.join(workDir, 'lock'),
    stale: 30_000,
    retries: { retries: 120, minTimeout: 500, maxTimeout: 500 },
  });

  try {
    // Recover the previous output if a process exited between the two renames.
    if (fs.existsSync(previousDir)) {
      if (fs.existsSync(outputDir)) await removeBuildDirectory(previousDir);
      else fs.renameSync(previousDir, outputDir);
    }
    await removeBuildDirectory(stagingDir);
    await fs.promises.mkdir(stagingDir);
    const result = await generate(stagingDir);

    const hadOutput = fs.existsSync(outputDir);
    if (hadOutput) fs.renameSync(outputDir, previousDir);
    try {
      fs.renameSync(stagingDir, outputDir);
    } catch (error) {
      if (hadOutput) fs.renameSync(previousDir, outputDir);
      throw error;
    }
    if (hadOutput) {
      await removeBuildDirectory(previousDir).catch((error) => {
        // The new output is already usable. The next build will retry this cleanup.
        console.warn('[build] 无法清理旧产物：', error.message);
      });
    }
    return result;
  } finally {
    try {
      await removeBuildDirectory(stagingDir);
    } finally {
      await release();
    }
  }
}

function removeBuildDirectory(directory) {
  return fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 3 });
}

module.exports = { replaceOutput };
