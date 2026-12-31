import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { audit } from '../packages/core/audit.mjs';
import { runBenchmark } from '../scripts/benchmark.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let temp;
test.beforeEach(async () => { temp = await fs.mkdtemp(path.join(os.tmpdir(), 'docsutra-v2-')); });
test.afterEach(async () => { await fs.rm(temp, { recursive: true, force: true }); });
const write = (rel, text) => fs.mkdir(path.dirname(path.join(temp, rel)), { recursive: true }).then(() => fs.writeFile(path.join(temp, rel), text));

test('offline: scan works with network and AI keys absent', async () => {
  await write('README.md', '# ok'); const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
  const r = spawnSync(process.execPath, [path.join(repo, 'packages/cli/index.mjs'), 'scan', '--root', temp, '--out-dir', path.join(temp, 'o')], { env, encoding: 'utf8' });
  assert.equal(r.status, 0); assert.equal(JSON.parse(await fs.readFile(path.join(temp, 'o/audit.json'), 'utf8')).environment.networkUsed, false);
});

// ---- benchmark gates (regressions in accuracy fail CI)
test('benchmark: precision and recall are 100% on the labelled corpus, tricky.md silent', async () => {
  const b = await runBenchmark(); assert.deepEqual(b.falsePositives, []); assert.deepEqual(b.falseNegatives, []); assert.equal(b.trickyMdFindings, 0); assert.ok(b.labelledIssues >= 18);
});
test('dogfood: DocSutra docs audit clean of errors with their own contract', async () => {
  const cfg = JSON.parse(await fs.readFile(path.join(repo, 'docsutra.config.json'), 'utf8')); const r = await audit(repo, cfg);
  assert.equal(r.summary.errors, 0, JSON.stringify(r.findings.filter(f => f.severity === 'error'), null, 1));
});

// ---- skills catalogue quality (each skill must be distinct, valid and honest)
test('16 skills: valid frontmatter, unique, name matches dir, honest backing', async () => {
  const dir = path.join(repo, '.agents/skills'); const names = (await fs.readdir(dir)).sort(); assert.equal(names.length, 16);
  const bodies = new Set(); const manifest = JSON.parse(await fs.readFile(path.join(repo, 'agents/manifest.json'), 'utf8'));
  const rules = (await import('../packages/core/rules.mjs')).RULES;
  for (const n of names) {
    const t = await fs.readFile(path.join(dir, n, 'SKILL.md'), 'utf8'); const fmm = t.match(/^---\nname: (.+)\ndescription: (.+)\n[\s\S]*?backing: (.+)\n---\n/);
    assert.ok(fmm, `${n}: frontmatter`); assert.equal(fmm[1], n); assert.ok(fmm[2].length <= 1024 && fmm[2].length > 60, `${n}: description length`); assert.match(fmm[2], /Use (when|before|after|to)/); assert.ok(!fmm[2].includes(': '), `${n}: ': ' breaks YAML`);
    assert.ok(!bodies.has(t.split('## When to use')[1]), `${n}: duplicate body`); bodies.add(t.split('## When to use')[1]);
    const m = manifest.agents.find(a => a.id === n); assert.ok(m, `${n}: in manifest`); assert.equal(m.backing, fmm[3]);
    for (const r of m.rules) assert.ok(r === 'all' || rules[r], `${n}: unknown rule ${r}`);
    if (fmm[3] === 'instructions-only') assert.deepEqual(m.rules, [], `${n}: instructions-only skills must not claim rules`);
    else assert.ok(m.rules.length, `${n}: CLI-backed skill needs rules`);
  }
  assert.equal(manifest.agents.length, 16);
});
