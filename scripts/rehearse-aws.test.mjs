import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox, ensureRecord, waitDns, checkCutover } from './rehearse-aws.mjs';
const zone = { name: 'example.com', status: 'active', name_servers: ['ns.example.com'] };
const c = { domain: 'sandbox.example.com', disposable: true, stage: 'test' };
const ip = '192.0.2.10';
await test('restrict automated rehearsal to an isolated sandbox label', () => {
  sandbox(c, zone);
  for (const change of [
    { stage: 'prod' },
    { disposable: false },
    { www: true },
    { update: 'core' },
    { domain: 'example.com' },
    { domain: 'www.example.com' },
    { domain: 'sandbox.other.com' },
  ])
    assert.throws(() => sandbox({ ...c, ...change }, zone));
});
await test('never adopt existing or wildcard records', async () => {
  for (const conflict of ['*.example.com', c.domain]) {
    const api = async (path, body) => {
      assert.equal(body, undefined);
      return path.includes(encodeURIComponent(conflict)) ? [{}] : [];
    };
    await assert.rejects(ensureRecord(api, c.domain, ip), /conflict/);
  }
});
await test('create only DNS-only Auto, reuse exact ID and refuse drift', async () => {
  let writes = 0;
  let record;
  const api = async (path, body) => {
    if (body) {
      writes++;
      record = { ...body, id: 'abc' };
      return record;
    }
    return path.includes(c.domain) && record ? [record] : [];
  };
  const saved = await ensureRecord(api, c.domain, ip);
  assert.deepEqual(saved, {
    id: 'abc',
    name: c.domain,
    type: 'A',
    content: ip,
    proxied: false,
    ttl: 1,
  });
  await ensureRecord(api, c.domain, ip, saved);
  await assert.rejects(ensureRecord(api, c.domain, ip, { ...saved, id: 'xyz' }));
  assert.equal(writes, 1);
});
await test('wait for every authority before polling local cache, bound retries', async () => {
  const calls = [];
  await waitDns(
    [async () => calls.push('ns') >= 2],
    async () => calls.push('local') >= 4,
    async () => undefined,
    5,
  );
  assert.deepEqual(calls, ['ns', 'ns', 'local', 'local', 'ns']);
  await assert.rejects(
    waitDns(
      [async () => false],
      async () => true,
      async () => undefined,
      2,
    ),
  );
});
await test('require a clean change in release ID', () => {
  checkCutover(['a', 'a', 'b'], 'a', 'b');
  for (const samples of [
    ['a', null, 'b'],
    ['a', 'b', 'a', 'b'],
    ['a', 'c', 'b'],
  ])
    assert.throws(() => checkCutover(samples, 'a', 'b'));
  assert.throws(() => checkCutover(['a'], 'a', 'a'));
});

await test('monitor refuses anything outside the exact rehearsal stack', async () => {
  const { startMonitor } = await import('./rehearse-aws.mjs');
  const saved = {
    ...c,
    stacks: {
      core: { id: 'sandbox-stack', resources: [['Host', 'AWS::EC2::Instance', 'i-test']] },
    },
  };
  const aws = (service, command) => {
    assert.equal(command, 'describe-instances');
    return {
      Reservations: [
        {
          Instances: [
            {
              InstanceId: saved.stacks.core.resources[0][2],
              Tags: [{ Key: 'aws:cloudformation:stack-id', Value: 'other' }],
            },
          ],
        },
      ],
    };
  };
  assert.throws(() => startMonitor(aws, saved), /ownership/);
});
