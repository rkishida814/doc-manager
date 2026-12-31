import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { guideFiles, repoName } from '../src/core/guide.js';

test('題名からリポジトリ名を決める', () => {
  assert.equal(repoName('whisker-paper', '2027-01-01'), 'whisker-paper');
  assert.equal(repoName('Bone Graft: 2nd', '2027-01-01'), 'Bone-Graft-2nd');
  assert.equal(repoName('骨補填材の原稿', '2027-01-01'), 'doc-20270101');
});
test('説明ファイルは、無いものと自動で入れたものだけを書く', () => {
  const names = (now) => guideFiles('T', (p) => now[p]).map(([p]) => p);
  assert.deepEqual(names({}), ['AGENTS.md', 'CLAUDE.md', 'README.md']);
  const done = Object.fromEntries(guideFiles('T', () => undefined));
  assert.deepEqual(names(done), []);
  const old = '# この原稿を AI が編集するときの決まり\n\n- 原稿は `docs/*.html`。1 行が…\n  - `doc outline`：…\n';
  assert.deepEqual(names({ ...done, 'AGENTS.md': old, 'README.md': '# paper-1\ndoc-manager project' }), ['AGENTS.md', 'README.md']);
  assert.deepEqual(names({ 'AGENTS.md': `${old}- 自分で足した決まり\n`, 'CLAUDE.md': '自分用', 'README.md': '# paper-1\n自分の説明' }), []);
});
test('コメントの対象は、書式の切れ目をまたいでもよい', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dm-'));
  try {
    mkdirSync(path.join(dir, 'docs'));
    writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'T', docs: [{ id: 'm', title: 'M' }] }));
    writeFileSync(path.join(dir, 'docs/m.html'), '<p id="x">Student’s <i>t</i>-test, <i>p</i> &lt; 0.05.</p>\n');
    const doc = (...a) => execFileSync(process.execPath, [path.resolve('bin/doc.js'), ...a], { cwd: dir, encoding: 'utf8' });
    doc('comment', 'x', "Student's t-test", 'A'); doc('comment', 'x', 'p < 0.05', 'B');
    const text = readFileSync(path.join(dir, 'docs/m.html'), 'utf8');
    assert.equal(text.replace(/<\/?span[^>]*>/g, ''), '<p id="x">Student’s <i>t</i>-test, <i>p</i> &lt; 0.05.</p>\n');
    assert.match(doc('comments'), /「Student’s t-test」[^]*「p < 0\.05」/);
  } finally { rmSync(dir, { recursive: true }); }
});
