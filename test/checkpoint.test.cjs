'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FileState } = require('../dist/state');
const { fingerprintRefs, validateVerified } = require('../dist/checkpoint');
const { runPipeline } = require('../dist/pipeline');

const now = Date.parse('2026-11-21T20:00:00Z');
const refs = { 'refs/heads/main': 'a'.repeat(40), 'refs/tags/v1': 'b'.repeat(40) };
const changed = { ...refs, 'refs/heads/topic': 'c'.repeat(40) };
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-checkpoint-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = { id: 123, full_name: 'example/one', name: 'one', owner: { login: 'example' }, fork: false,
    pushed_at: new Date(now - 1000).toISOString(), clone_url: 'https://github.com/example/one.git' };
  let source = refs, target = refs, fail = false, transfers = 0, reads = 0, namespace = 'mirror';
  const config = { version: 1, source: { github: { owners: [{ name: 'example', kind: 'user', minVisible: 1 }], excludeForks: true, exclude: [] } },
    destination: { gitlab: { visibility: 'private' } }, sync: { activityHours: 48 } };
  const provider = { rootGroup: 'backup', githubRepositories: async () => [repo], githubUser: async () => 'example',
    gitlabUser: async () => namespace, verifyRootGroup: async () => 1, githubRefs: async () => source,
    gitlabRefs: async () => { reads++; return target; } };
  return { repo, state: () => new FileState(dir), counts: () => ({ reads, transfers }),
    source: value => { source = value; }, target: value => { target = value; }, fail: value => { fail = value; }, namespace: value => { namespace = value; },
    async run(audit = false) {
      await runPipeline({ provider, config, state: new FileState(dir), workspace: dir, githubToken: 'fake', gitlabToken: 'fake', audit },
        { clock: () => now, sleep: async () => assert.fail('unexpected retry'), transfer: () => {
          transfers++; if (!fail) target = source; return { failed: fail, rateLimited: [] };
        } });
    } };
}

test('canonical fingerprint covers branch and tag names and SHAs, independent of order', () => {
  assert.equal(fingerprintRefs(refs), fingerprintRefs(Object.fromEntries(Object.entries(refs).reverse())));
  assert.notEqual(fingerprintRefs(refs), fingerprintRefs(changed));
  assert.notEqual(fingerprintRefs(refs), fingerprintRefs({ ...refs, 'refs/tags/v1': 'd'.repeat(40) }));
  assert.notEqual(fingerprintRefs(refs), fingerprintRefs({ 'refs/heads/main': refs['refs/heads/main'] }));
});
test('two runs: verified unchanged repository makes zero further GitLab repo reads or transfers', async t => {
  const f = fixture(t);
  // Existing artifact format is preserved during the first run.
  f.state().write('pending.json', { version: 1, names: [] });
  await f.run();
  assert.deepEqual(f.counts(), { reads: 1, transfers: 0 });
  assert.equal(f.state().getVerified()['123'].fingerprint, fingerprintRefs(refs));
  f.repo.pushed_at = '2020-01-01T00:00:00Z';
  await f.run();
  assert.deepEqual(f.counts(), { reads: 1, transfers: 0 });
  assert.equal(f.state().read('plan.json').cached, 1);
  f.source(changed);
  await f.run();
  assert.deepEqual(f.counts(), { reads: 3, transfers: 1 });
  assert.equal(f.state().getVerified()['123'].fingerprint, fingerprintRefs(changed));
  await f.run();
  assert.deepEqual(f.counts(), { reads: 3, transfers: 1 });
});
test('failed changed transfer invalidates cache, retains pending, succeeds and checkpoints on retry', async t => {
  const f = fixture(t);
  await f.run();
  f.source(changed); f.fail(true);
  await assert.rejects(f.run(), /still require a verified backup/);
  assert.deepEqual([...f.state().getPending()], ['example/one']);
  assert.deepEqual(f.state().getVerified(), {});
  f.fail(false); await f.run();
  assert.deepEqual([...f.state().getPending()], []);
  assert.equal(f.state().getVerified()['123'].fingerprint, fingerprintRefs(changed));
});
test('pending, target change, new repo ID and explicit audit all bypass checkpoint', async t => {
  const f = fixture(t); await f.run();
  f.state().setPending(['example/one']); await f.run();
  assert.equal(f.counts().reads, 2);
  f.namespace('other-mirror'); await f.run();
  assert.equal(f.counts().reads, 3);
  f.repo.id = 456; await f.run();
  assert.equal(f.counts().reads, 4);
  f.target(changed); // Extra target refs are allowed.
  await f.run(true);
  assert.equal(f.counts().reads, 5);
  f.target({ 'refs/heads/main': 'd'.repeat(40) });
  await f.run(true);
  assert.deepEqual(f.counts(), { reads: 7, transfers: 1 });
});
test('missing historical checkpoint means cold verification; malformed entries fail closed', async t => {
  const f = fixture(t);
  assert.deepEqual(validateVerified(undefined), {});
  assert.throws(() => validateVerified({ '123': { target: 'mirror/one', fingerprint: 'not-a-hash' } }), /Invalid verified/);
  f.state().write('pending.json', { version: 1, names: ['example/one'], verified: { '123': {} } });
  await assert.rejects(f.run(), /Invalid verified/);
  assert.equal(f.counts().reads, 0);
  assert.deepEqual([...f.state().getPending()], ['example/one']);
});
