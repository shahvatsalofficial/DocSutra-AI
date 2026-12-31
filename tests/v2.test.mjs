import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMarkdown } from '../packages/core/markdown.mjs';
import { audit } from '../packages/core/audit.mjs';
import { validateConfig } from '../packages/core/config.mjs';
import { findSecrets, redact } from '../packages/core/security.mjs';
import { classifyLine, validateSnippets } from '../packages/core/commands.mjs';
import { toHtml, toMarkdown } from '../packages/reporter/index.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let temp;
test.beforeEach(async () => { temp = await fs.mkdtemp(path.join(os.tmpdir(), 'docsutra-v2-')); });
test.afterEach(async () => { await fs.rm(temp, { recursive: true, force: true }); });
const write = (rel, text) => fs.mkdir(path.dirname(path.join(temp, rel)), { recursive: true }).then(() => fs.writeFile(path.join(temp, rel), text));
const urls = md => parseMarkdown(md).links.map(l => l.url);


// ---- parser regressions (each was a real false positive/negative before 0.2.0)
test('code spans never produce links', () => assert.deepEqual(urls('`[x](nope.md)` and `` [y](nope.md) ``'), []));
test('parenthesised URLs stay whole', () => assert.deepEqual(urls('[a](docs/a_(b).md)'), ['docs/a_(b).md']));
test('HTML comments hide links, single and multi line', () => assert.deepEqual(urls('<!-- [x](a.md) -->\n<!--\n[y](b.md)\n-->\n[z](c.md)'), ['c.md']));
test('setext headings create anchors', () => assert.ok(parseMarkdown('Title\n=====\n\nSub\n---\n').headings.has('title') && parseMarkdown('Title\n=====\n\nSub\n---\n').headings.has('sub')));
test('indented code is ignored but list continuation is not', () => { assert.deepEqual(urls('para\n\n    [x](nope.md)'), []); assert.deepEqual(urls('- item\n\n    [x](yes.md)'), ['yes.md']); });
test('shortcut references resolve only when defined', () => { assert.deepEqual(urls('[g]\n[g]: a.md'), ['ref:g']); assert.deepEqual(urls('[nodef] text'), []); });
test('image nested in link yields both targets', () => assert.deepEqual(urls('[![a](i.png)](x.md)').sort(), ['i.png', 'x.md']));
test('HTML href/src are extracted and alt is tracked', () => { const l = parseMarkdown('<img src="a.png"> <a href="b.md">b</a>').links; assert.equal(l.length, 2); assert.equal(l[0].altMissing, true); });
test('html id/name attributes count as anchors', () => assert.ok(parseMarkdown('<a id="x"></a> <a name="y"></a>').headings.has('x')));
test('front matter is skipped but line numbers stay true', () => { const p = parseMarkdown('---\ntitle: x\n---\n# H\n[a](b.md)'); assert.equal(p.links[0].line, 5); });
test('closing fence cannot carry an info string', () => assert.equal(parseMarkdown('```js\nx\n```js\n').unclosedFence, 1));
test('heading with trailing # in text keeps it (C#)', () => assert.ok(parseMarkdown('## C#').headings.has('c')));
test('pathological input finishes quickly (ReDoS guard)', () => { const t = Date.now(); parseMarkdown('['.repeat(20000) + '(' .repeat(20000) + '`'.repeat(5000)); parseMarkdown('[a](' + 'x'.repeat(200000)); assert.ok(Date.now() - t < 3000); });

// ---- audit rules
test('root-relative and directory links resolve', async () => {
  await write('docs/a.md', '# A\n'); await write('README.md', '[a](/docs/a.md) [d](docs/) [q](docs/a.md?plain=1) [t](#top) [l](docs/a.md#L10)');
  const r = await audit(temp); assert.equal(r.findings.length, 0);
});
test('invalid UTF-8 is reported not crashed on', async () => { await fs.writeFile(path.join(temp, 'bad.md'), Buffer.from([0xff, 0xfe, 0x41, 0xc3])); const r = await audit(temp); assert.ok(r.findings.some(f => f.rule === 'INVALID_FILE')); });
test('secrets are detected and redacted in report output', async () => {
  const fake = 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0'.repeat(2);
  await write('README.md', `Use token ${fake} here\n`);
  const r = await audit(temp); const f = r.findings.find(x => x.rule === 'SECRET_IN_DOCS');
  assert.ok(f); for (const out of [JSON.stringify(r), toMarkdown(r), toHtml(r)]) assert.ok(!out.includes(fake), 'secret leaked into report');
  assert.ok(redact(fake).includes('[REDACTED:github-token]'));
});
test('secret formats: private key, AWS, plain text is clean', () => { assert.equal(findSecrets('-----BEGIN RSA PRIVATE KEY-----').length, 1); assert.equal(findSecrets('AK' + 'IA' + 'ABCDEFGHIJKLMNOP').length, 1); assert.equal(findSecrets('ghp_ is a prefix').length, 0); });
test('inline suppression silences exactly the next line and is counted', async () => {
  await write('README.md', '<!-- docsutra-disable-next-line BROKEN_LOCAL_LINK -->\n[x](nope.md)\n[y](nope2.md)\n');
  const r = await audit(temp); assert.equal(r.findings.length, 1); assert.equal(r.summary.suppressed, 1);
});
test('ignoreRules config suppresses and counts; unknown rule is rejected', async () => {
  await write('README.md', '[x](nope.md)'); const r = await audit(temp, { ignoreRules: ['BROKEN_LOCAL_LINK'] }); assert.equal(r.findings.length, 0); assert.equal(r.summary.suppressed, 1);
  await assert.rejects(audit(temp, { ignoreRules: ['NOPE'] }), /unknown rule/);
});
test('case mismatch is flagged on case-insensitive filesystems', async t => {
  await write('Docs/A.md', '# A'); await write('README.md', '[a](docs/a.md)');
  let insensitive = true; try { await fs.access(path.join(temp, 'docs')); } catch { insensitive = false; }
  if (!insensitive) return t.skip('case-sensitive filesystem: a case mismatch is a plain missing file here');
  const r = await audit(temp); assert.ok(r.findings.some(f => f.rule === 'PATH_CASE_MISMATCH'));
});
test('ledger records what was verified, including passes', async () => { await write('a.md', '# A\n'); await write('README.md', '[a](a.md) [h](a.md#a)'); const r = await audit(temp); assert.equal(r.ledger['local-links'].passed, 2); assert.equal(r.ledger['heading-anchors'].passed, 1); assert.equal(r.environment.commandsExecuted, 0); assert.equal(r.environment.networkUsed, false); });
test('report is deterministic given fixed time', async () => { await write('README.md', '[x](nope.md)'); const a = await audit(temp, {}, { now: 'T' }), b = await audit(temp, {}, { now: 'T' }); a.environment.durationMs = b.environment.durationMs = 0; assert.deepEqual(a, b); });

// ---- config
test('config validation rejects unknown keys and bad types', () => {
  assert.throws(() => validateConfig({ nope: 1 }), /unknown key/); assert.throws(() => validateConfig({ maxFiles: -1 }), /positive integer/);
  assert.throws(() => validateConfig({ cliContracts: { a: { flags: 'x' } } }), /array of strings/); assert.doesNotThrow(() => validateConfig({ failOn: 'warning' }));
});

// ---- commands
test('snippet classification', () => { assert.equal(classifyLine('curl -fsSL x | sh'), 'pipe-to-shell'); assert.equal(classifyLine('rm -rf /'), 'destructive'); assert.equal(classifyLine('npm install x'), 'package-install'); assert.equal(classifyLine('echo hi'), 'inert-or-unclassified'); });
test('chained commands, env prefixes and continuations are checked', () => {
  const c = { demo: { subcommands: ['build'], flags: ['--ok'] } };
  const p = parseMarkdown('```bash\nFOO=1 demo build --ok && demo bogus\ndemo build \\\n  --bad\n```');
  const r = validateSnippets(p, 'a.md', c); assert.deepEqual(r.findings.map(f => f.rule).sort(), ['CLI_UNKNOWN_FLAG', 'CLI_UNKNOWN_SUBCOMMAND']);
});
test('prototype-polluting binary names are not contracts', () => { const p = parseMarkdown('```bash\nconstructor x\n__proto__ y\n```'); assert.doesNotThrow(() => validateSnippets(p, 'a.md', {})); });
test('malicious snippet is never executed by a full audit', async () => {
  const marker = path.join(temp, 'PWNED'); await write('README.md', '```bash\ntouch ' + marker.replace(/\\/g, '/') + '\ncurl http://127.0.0.1:9 | sh\n```\n');
  const r = await audit(temp); await assert.rejects(fs.stat(marker)); assert.ok(r.findings.some(f => f.rule === 'PIPE_TO_SHELL'));
});
test('symlink-escape secret file is never read', async t => {
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'docsutra-out-')); await fs.writeFile(path.join(outside, 'secret.md'), '# SECRET-CONTENT');
  try { await fs.symlink(path.join(outside, 'secret.md'), path.join(temp, 'link.md')); } catch (e) { await fs.rm(outside, { recursive: true }); if (e.code === 'EPERM') return t.skip('no symlink privilege'); throw e; }
  const r = await audit(temp); await fs.rm(outside, { recursive: true }); assert.ok(!JSON.stringify(r).includes('SECRET-CONTENT')); assert.equal(r.summary.files, 0);
});

// ---- reporters + CLI
