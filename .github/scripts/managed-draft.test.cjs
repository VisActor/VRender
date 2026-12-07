const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const script = readFileSync(join(__dirname, 'managed-draft.cjs'), 'utf8');
const version = '1.2.3', releaseSha = 'b'.repeat(40);
const sections = { en: '# v1.2.3\n\n- Fix label.', zh: '# v1.2.3\n\n- 修复标签。' };
const sha256 = Object.fromEntries(Object.entries(sections).map(([lang, text]) =>
  [lang, createHash('sha256').update(text).digest('hex')]));

// 脚本走真实的 check 和 draft 入口，GitHub、文件系统回执使用本地替身。
function exercise(phase, { existing = [], corrupt = false, listed = true, managed = true, tagRows = '' } = {}) {
  const operations = [];
  const read = path => {
    if (path.endsWith('manifest.json')) return JSON.stringify({ repository: 'VisActor/VRender', version, releaseSha });
    if (path.endsWith(version + '.json')) return JSON.stringify({ version, sha256 });
    const lang = path.includes('/zh/') ? 'zh' : 'en';
    return (corrupt && lang === 'en' ? '# v1.2.3\n\n- Changed.' : sections[lang]) + '\n\n# v1.2.2\n';
  };
  const run = (bin, args) => {
    if (bin === 'git') {
      if (args[0] === 'ls-remote') return tagRows;
      assert.equal(args[0], 'show');
      assert.ok(args[1].startsWith(releaseSha + ':'));
      return read(args[1]);
    }
    assert.equal(bin, 'gh');
    if (args[0] === 'api') {
      if (!listed) throw Error('API unavailable');
      return JSON.stringify([existing]);
    }
    operations.push(Array.from(args));
    return '';
  };
  const modules = { 'node:child_process': { execFileSync: run }, 'node:fs': {
    existsSync: () => managed, readFileSync: read, appendFileSync: (_, value) => operations.push(value)
  } };
  runInNewContext(script, { require: name => modules[name] ?? require(name),
    process: { argv: ['node', 'managed-draft.cjs', phase], env: { TAG: 'v'+version, RELEASE_ARTIFACT_DIR: '/artifacts', GITHUB_OUTPUT: '/output' } } });
  return operations;
}

test('受管 tag 仅在双语日志匹配时跳过历史 changelog 任务', () => {
  assert.deepEqual(exercise('check'), ['verified=true\n']);
  assert.deepEqual(exercise('check', { managed: false }), []);
  assert.throws(() => exercise('check', { corrupt: true }), /冲突/);
});

test('草稿只为已核验发布提交创建一次，故障及冲突不重建', () => {
  const [args] = exercise('draft');
  assert.equal(args[args.indexOf('--target')+1], releaseSha);
  assert.ok(args.includes('--draft'));
  assert.deepEqual(exercise('draft', { existing: [{ tag_name: 'v'+version, target_commitish: releaseSha }] }), []);
  assert.throws(() => exercise('draft', { existing: [{ tag_name: 'v'+version, target_commitish: 'main' }] }), /目标冲突/);
  assert.throws(() => exercise('draft', { listed: false }), /API unavailable/);
  const ref='refs/tags/v'+version;
  assert.throws(() => exercise('draft', {tagRows:'d'.repeat(40)+'\t'+ref}), /tag 目标冲突/);
  assert.ok(exercise('draft', {tagRows:'d'.repeat(40)+'\t'+ref+'\n'+releaseSha+'\t'+ref+'^{}'})[0].includes('--draft'));
});
