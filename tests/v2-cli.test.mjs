import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { audit } from '../packages/core/audit.mjs';
import { toHtml, toSarif } from '../packages/reporter/index.mjs';
import { run, parseArgs } from '../packages/cli/index.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let temp;
test.beforeEach(async () => { temp = await fs.mkdtemp(path.join(os.tmpdir(), 'docsutra-v2-')); });
test.afterEach(async () => { await fs.rm(temp, { recursive: true, force: true }); });
const write = (rel, text) => fs.mkdir(path.dirname(path.join(temp, rel)), { recursive: true }).then(() => fs.writeFile(path.join(temp, rel), text));

test('SARIF output is valid 2.1.0 shape with rule metadata', async () => { await write('README.md', '[x](nope.md)'); const s = toSarif(await audit(temp)); assert.equal(s.version, '2.1.0'); assert.equal(s.runs[0].results[0].ruleId, 'BROKEN_LOCAL_LINK'); assert.equal(s.runs[0].results[0].locations[0].physicalLocation.region.startLine, 1); assert.ok(s.runs[0].tool.driver.rules.length > 5); });
test('HTML report is self-contained: no scripts, no external requests', async () => { await write('README.md', '[x](nope.md)'); const h = toHtml(await audit(temp)); assert.ok(!/<script/i.test(h)); assert.ok(!/(src|href)=["']https?:/i.test(h)); assert.ok(h.includes('prefers-color-scheme')); assert.ok(h.includes('lang="en"')); });
test('scan writes json, md and html by default', async () => {
  await write('README.md', '# Ok\n'); const log = []; const code = await run(['scan', '--root', temp], { log: s => log.push(s) });
  assert.equal(code, 0); for (const f of ['audit.json', 'audit.md', 'audit.html']) await fs.stat(path.join(temp, '.docsutra', f));
});
test('--out infers format from extension', async () => { await write('README.md', '# Ok\n'); await run(['scan', '--root', temp, '--out', path.join(temp, 'r.md')], { log: () => {} }); assert.ok((await fs.readFile(path.join(temp, 'r.md'), 'utf8')).startsWith('# DocSutra AI')); });
test('--fail-on warning and --baseline gating', async () => {
  await write('README.md', '![](x.png)\n'); await write('x.png', 'x');
  assert.equal(await run(['scan', '--root', temp, '--out-dir', path.join(temp, 'o')], { log: () => {} }), 0);
  assert.equal(await run(['scan', '--root', temp, '--out-dir', path.join(temp, 'o'), '--fail-on', 'warning'], { log: () => {} }), 1);
  assert.equal(await run(['scan', '--root', temp, '--out-dir', path.join(temp, 'o2'), '--fail-on', 'warning', '--baseline', path.join(temp, 'o', 'audit.json')], { log: () => {} }), 0);
});
test('CLI errors: bad config, bad format, missing baseline reject (exit 2 path)', async () => {
  await write('README.md', '# x'); await write('docsutra.config.json', '{"bogus":1}');
  await assert.rejects(run(['scan', '--root', temp], { log: () => {} }), /unknown key/);
  await fs.rm(path.join(temp, 'docsutra.config.json')); await assert.rejects(run(['scan', '--root', temp, '--format', 'pdf'], { log: () => {} }), /Format must be/);
  await assert.rejects(run(['scan', '--root', temp, '--baseline', 'nope.json', '--out-dir', path.join(temp, 'o')], { log: () => {} }), /Cannot read baseline/);
  await assert.rejects(run(['wat'], { log: () => {} }), /Unknown command/);
});
test('arg parser keeps = inside values and boolean flags', () => { assert.equal(parseArgs(['--root=a=b']).root, 'a=b'); assert.equal(parseArgs(['--force', '--host', 'x']).force, true); });
test('real process: exit code 1 on broken docs, 0 on clean, 2 on error', async () => {
  const cli = path.join(repo, 'packages/cli/index.mjs'); await write('README.md', '[x](nope.md)');
  const sh = a => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' });
  assert.equal(sh(['scan', '--root', temp, '--out-dir', path.join(temp, 'o')]).status, 1);
  assert.equal(sh(['scan', '--root', temp, '--out-dir', path.join(temp, 'o'), '--fail-on', 'none']).status, 0);
  assert.equal(sh(['bogus']).status, 2); assert.equal(sh(['version']).stdout.trim(), JSON.parse(await fs.readFile(path.join(repo, 'package.json'), 'utf8')).version);
});
test('CLI still runs when launched through a symlinked bin (npm/npx style)', async t => {
  const link = path.join(temp, 'docsutra-bin.mjs');
  try { await fs.symlink(path.join(repo, 'packages/cli/index.mjs'), link); } catch (e) { if (e.code === 'EPERM') return t.skip('no symlink privilege'); throw e; }
  assert.match(spawnSync(process.execPath, [link, 'version'], { encoding: 'utf8' }).stdout, /\d+\.\d+\.\d+/);
});
