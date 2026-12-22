import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeployment, recordStack } from './aws-deployment.mjs';
import { teardown } from './teardown-aws.mjs';

const account = '123456789012';
const region = 'us-east-1';
const target = account + '/' + region + '/demo/test';
const args = [
  '--profile',
  'sandbox',
  '--account',
  account,
  '--region',
  region,
  '--project',
  'demo',
  '--stage',
  'test',
  '--manifest',
  'test.json',
];

function fixture() {
  const manifest = createDeployment({ account, region, project: 'demo', stage: 'test' });
  const { prefix } = manifest;
  const layers = ['access', 'storage', 'core'];
  const live = new Map();
  const writes = [];
  const calls = [];
  for (const layer of layers) {
    const name = prefix + '-' + layer;
    const id = 'arn:aws:cloudformation:' + region + ':' + account + ':stack/' + name + '/original';
    const stack = {
      StackName: name,
      StackId: id,
      CreationTime: '2026-01-01',
      StackStatus: 'CREATE_COMPLETE',
      Tags: [
        { Key: 'Deployment', Value: target },
        { Key: 'DeploymentPrefix', Value: prefix },
      ],
    };
    const resources =
      layer === 'core'
        ? { Host: ['AWS::EC2::Instance', 'i-owned'], Db: ['AWS::RDS::DBInstance', 'db-owned'] }
        : layer === 'storage'
          ? { Data: ['AWS::S3::Bucket', 'bucket-owned'] }
          : { Role: ['AWS::IAM::Role', 'role-owned'] };
    const rows = Object.entries(resources).map(
      ([LogicalResourceId, [ResourceType, PhysicalResourceId]]) => ({
        LogicalResourceId,
        ResourceType,
        PhysicalResourceId,
      }),
    );
    recordStack(manifest, layer, id, stack, rows);
    live.set(name, { stack, rows });
  }
  manifest.stacks.core.data = { root: 'vol-root', database: 'db-id' };
  const options = {};
  function aws(service, action, ...params) {
    calls.push(action);
    const id = params[1];
    if (service === 'sts') return { Account: options.account ?? account };
    if (service === 'ec2')
      return {
        Reservations: [
          {
            Instances: [
              {
                RootDeviceName: '/dev/xvda',
                BlockDeviceMappings: [{ DeviceName: '/dev/xvda', Ebs: { VolumeId: 'vol-root' } }],
              },
            ],
          },
        ],
      };
    if (service === 'rds')
      return { DBInstances: [{ DbiResourceId: 'db-id', DeletionProtection: !!options.protected }] };
    if (action === 'describe-stacks') {
      const current = live.get(id);
      return { Stacks: current ? [current.stack] : [] };
    }
    if (action === 'wait') {
      if (options.failure) throw Error('wait failed');
      if (options.swap) live.get(prefix + '-core').rows[0].PhysicalResourceId = 'i-other';
      return {};
    }
    if (action === 'delete-stack') {
      writes.push(id);
      return {};
    }
    const entry = live.get(id.split('/')[1]);
    if (action === 'get-template')
      return {
        TemplateBody: {
          Resources: Object.fromEntries(
            entry.rows.map((r) => [
              r.LogicalResourceId,
              {
                Type: r.ResourceType,
                DeletionPolicy:
                  r.LogicalResourceId === 'Db'
                    ? 'Snapshot'
                    : r.LogicalResourceId === 'Data'
                      ? (options.policy ?? 'Retain')
                      : 'Delete',
              },
            ]),
          ),
        },
      };
    if (action === 'list-stack-resources') return { StackResourceSummaries: entry.rows };
    throw Error('Unexpected call ' + action);
  }
  const apply = [...args, '--confirm', target + '/' + prefix];
  return {
    manifest,
    options,
    writes,
    calls,
    live,
    core: live.get(prefix + '-core'),
    run: (argv = apply) =>
      teardown(
        argv,
        aws,
        () => undefined,
        () => JSON.stringify(manifest),
      ),
  };
}
await test('setup generates a unique searchable prefix per deployment', () => {
  const a = fixture().manifest.prefix;
  assert.match(a, /^demo-test-[a-f0-9]{12}$/);
  assert.notEqual(a, fixture().manifest.prefix);
});
await test('plan and already removed deployments make no changes', () => {
  const f = fixture();
  f.run(args);
  f.live.clear();
  f.run();
  assert.deepEqual(f.writes, []);
});
for (const [name, change] of Object.entries({
  account: (f) => (f.options.account = '111111111111'),
  owner: (f) => (f.core.stack.Tags[0].Value = 'other'),
  prefix: (f) => f.core.stack.Tags.pop(),
  retention: (f) => (f.options.policy = 'Delete'),
  protection: (f) => (f.options.protected = true),
  replacement: (f) => (f.core.stack.StackId += 'new'),
  update: (f) => (f.core.stack.LastUpdatedTime = 'later'),
  imported: (f) =>
    f.core.rows.push({
      LogicalResourceId: 'Other',
      ResourceType: 'AWS::EC2::Instance',
      PhysicalResourceId: 'i-other',
    }),
  missing: (f) => f.core.rows.pop(),
  instance: (f) => (f.core.rows[0].PhysicalResourceId = 'i-other'),
  manifest: (f) => delete f.manifest.stacks.core,
})) {
  await test('rejects ' + name + ' before any deletion', () => {
    const f = fixture();
    change(f);
    assert.throws(() => f.run());
    assert.deepEqual(f.writes, []);
  });
}
await test('requires the saved manifest and exact confirmation', () => {
  const f = fixture();
  assert.throws(() => f.run(args.slice(0, -2)));
  assert.throws(() => f.run([...args, '--confirm', target]));
  assert.deepEqual(f.writes, []);
});
await test('only deletes recorded stack ARNs in order, ignoring similar names', () => {
  const f = fixture();
  f.live.set(f.manifest.prefix + '-core-other', { stack: { StackId: 'unrelated' } });
  f.run();
  assert.deepEqual(
    f.writes,
    ['access', 'storage', 'core'].map((layer) => f.manifest.stacks[layer].id),
  );
  assert.deepEqual(
    f.calls.filter((x) => ['delete-stack', 'wait'].includes(x)),
    Array.from({ length: 3 }, () => ['delete-stack', 'wait']).flat(),
  );
});
await test('rechecks resources during deletion', () => {
  const f = fixture();
  f.options.swap = true;
  assert.throws(() => f.run());
  assert.ok(!f.writes.includes(f.manifest.stacks.core.id));
});
await test('stops on failure and resumes with remaining stacks', () => {
  const f = fixture();
  f.options.failure = true;
  assert.throws(() => f.run(), /wait failed/);
  assert.equal(f.writes.length, 1);
  f.live.delete(f.manifest.prefix + '-access');
  f.options.failure = false;
  f.run();
  assert.equal(f.writes.length, 3);
});
await test('setup refuses to adopt an existing stack or overwrite a record', () => {
  const { manifest, core } = fixture();
  assert.throws(
    () => recordStack(manifest, 'core', core.stack.StackId, core.stack, core.rows),
    /overwrite/,
  );
  delete manifest.stacks.core;
  assert.throws(
    () => recordStack(manifest, 'core', core.stack.StackId + 'another', core.stack, core.rows),
    /newly created/,
  );
  assert.deepEqual(manifest.stacks.core, undefined);
});
