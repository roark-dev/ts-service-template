import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeployment } from './aws-deployment.mjs';
import { bootstrapSql } from './aws-release.mjs';
import { updateParameter } from './aws-update.mjs';
import { configure, provision, template, preflight } from './deploy-aws.mjs';
import { teardown } from './teardown-aws.mjs';

await test('bootstrap sends independent SCRAM verifiers and no plaintext passwords', () => {
  const password = 'a'.repeat(48);
  const sql = bootstrapSql(() => password);
  assert.ok(!sql.includes(password));
  const values = [...sql.matchAll(/PASSWORD '([^']+)'/g)].map((m) => m[1]);
  assert.equal(new Set(values).size, 2);
  for (const value of values)
    assert.match(
      value,
      /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/,
    );
  assert.throws(() => bootstrapSql(() => 'invalid'), /credential format/);
});

await test('core updates pin the original resolved image even for legacy SSM parameters', () => {
  const ami = 'ami-0123456789abcdef0';
  const key = { ParameterKey: 'Image' };
  const pinned = { ...key, ParameterValue: ami };
  assert.deepEqual(updateParameter(pinned), pinned);
  assert.deepEqual(
    updateParameter({ ...key, ParameterValue: '/latest', ResolvedValue: ami }),
    pinned,
  );
  assert.throws(() => updateParameter({ ...key, ParameterValue: '/latest' }), /AMI/);
});

const args = [
  '--profile',
  'sandbox',
  '--account',
  '123456789012',
  '--project',
  'demo',
  '--stage',
  'test',
  '--region',
  'us-east-1',
  '--manifest',
  'test.json',
];
const config = configure([...args, '--domain', 'test.example.org', '--disposable']);
await test('rejects unsafe inputs and disposable production', () => {
  for (const domain of ['app\nexample.org', 'bad;command', 'https://app.example.org', 'bad..org'])
    assert.throws(() => configure([...args, '--domain', domain]));
  assert.throws(() =>
    configure([...args.slice(0, 6), '--domain', 'app.example.org', '--disposable']),
  );
});
await test('wrong account stops before any provisioning', () => {
  assert.throws(() => preflight(config, () => ({ Account: '000000000000' })), /account/i);
});
await test('normal templates retain files, images and secrets and snapshot the private DB', () => {
  const { Database, Images, Api, Data, Web } = template('core', false).Resources;
  assert.equal(Database.DeletionPolicy, 'Snapshot');
  assert.equal(Database.Properties.PubliclyAccessible, false);
  assert.equal(Database.Properties.DeletionProtection, true);
  assert.equal(Images.DeletionPolicy, 'Retain');
  assert.equal(Api.DeletionPolicy, 'Retain');
  assert.equal(template('storage', false).Resources.Bucket.DeletionPolicy, 'Retain');
  assert.deepEqual(
    Data.Properties.SecurityGroupIngress.map((r) => r.SourceSecurityGroupId),
    [{ Ref: 'Web' }],
  );
  assert.deepEqual(
    Web.Properties.SecurityGroupIngress.map((r) => r.FromPort),
    [80, 443],
  );
});
await test('disposable stack creation, resume, repeat deployment and exact purge', () => {
  const saved = createDeployment(config);
  saved.disposable = true;
  saved.tags.Disposable = 'true';
  saved.engine = '18.3';
  const stacks = new Map();
  const deleted = [];
  const calls = [];
  let lookups = 0;
  let interrupted = true;
  let extra = false;
  let occupied = false;
  let images = [];
  let dbId = 'db-123';
  function aws(service, action, ...params) {
    if (service === 'ssm') {
      assert.equal(action, 'get-parameter');
      lookups++;
      return { Parameter: { Value: 'ami-0123456789abcdef0' } };
    }
    if (service === 'sts') return { Account: config.account };
    if (service === 'rds')
      return { DBInstances: [{ DeletionProtection: false, DbiResourceId: dbId }] };
    if (service === 'ec2')
      return {
        Reservations: [
          {
            Instances: [
              {
                RootDeviceName: '/dev/xvda',
                BlockDeviceMappings: [
                  { DeviceName: '/dev/xvda', Ebs: { VolumeId: 'vol-root' } },
                  ...(extra ? [{ DeviceName: '/dev/xvdb' }] : []),
                ],
              },
            ],
          },
        ],
      };
    if (service === 's3api') return occupied ? { Versions: [{ Key: 'other' }] } : {};
    if (service === 'ecr') return { imageDetails: images };
    const input = (key) => params[params.indexOf('--' + key) + 1];
    if (action === 'create-stack') {
      const name = input('stack-name');
      const id = 'arn:aws:cloudformation:us-east-1:123456789012:stack/' + name + '/uuid';
      assert.ok(!stacks.has(id));
      const body = JSON.parse(input('template-body'));
      if (name.endsWith('-core')) {
        assert.equal(body.Parameters.Image.Type, 'AWS::EC2::Image::Id');
        assert.equal(calls.at(-1).ami, 'ami-0123456789abcdef0');
        assert.ok(
          JSON.parse(input('parameters')).some(
            (p) => p.ParameterKey === 'Image' && p.ParameterValue === saved.ami,
          ),
        );
      }
      const stack = {
        StackId: id,
        StackName: name,
        CreationTime: 'now',
        StackStatus: 'CREATE_COMPLETE',
        Tags: JSON.parse(input('tags')),
        Outputs: Object.keys(body.Outputs ?? {}).map((OutputKey) => ({
          OutputKey,
          OutputValue: 'fixture',
        })),
      };
      const rows = Object.entries(body.Resources).map(([LogicalResourceId, r]) => ({
        LogicalResourceId,
        ResourceType: r.Type,
        PhysicalResourceId: name + '-' + LogicalResourceId,
      }));
      stacks.set(id, { stack, rows, body });
      return { StackId: id };
    }
    if (action === 'wait') {
      if (interrupted) {
        interrupted = false;
        throw Error('interrupted');
      }
      return {};
    }
    const key = input('stack-name');
    const found = stacks.get(key) ?? [...stacks.values()].find((x) => x.stack.StackName === key);
    if (action === 'describe-stacks') return { Stacks: found ? [found.stack] : [] };
    if (action === 'list-stack-resources') return { StackResourceSummaries: found.rows };
    if (action === 'get-template') return { TemplateBody: found.body };
    if (action === 'delete-stack') {
      deleted.push(key);
      return {};
    }
    throw Error('unexpected ' + action);
  }
  const run = () =>
    provision(config, saved, aws, () => calls.push(globalThis.structuredClone(saved)));
  assert.throws(run, /interrupted/);
  assert.ok(calls.at(-1).pending.core);
  run();
  run();
  assert.equal(stacks.size, 3);
  assert.equal(lookups, 1);
  const destroy = (flags) =>
    teardown(
      [...args, ...flags],
      aws,
      () => undefined,
      () => JSON.stringify(saved),
    );
  assert.throws(() => destroy(['--confirm', saved.target + '/' + saved.prefix]));
  assert.throws(() => destroy(['--purge', '--confirm', saved.target + '/' + saved.prefix]));
  const purge = ['--purge', '--confirm', 'purge/' + saved.target + '/' + saved.prefix];
  extra = true;
  assert.throws(() => destroy(purge), /disk/);
  extra = false;
  dbId = 'db-replacement';
  assert.throws(() => destroy(purge), /database/i);
  dbId = 'db-123';
  occupied = true;
  assert.throws(() => destroy(purge), /bucket/i);
  occupied = false;
  images = [{ imageDigest: 'sha256:other' }];
  assert.throws(() => destroy(purge), /Unrecorded ECR/);
  images = [];
  destroy(['--purge']);
  assert.deepEqual(deleted, []);
  destroy(['--purge', '--confirm', 'purge/' + saved.target + '/' + saved.prefix]);
  assert.deepEqual(
    deleted,
    ['access', 'storage', 'core'].map((l) => saved.stacks[l].id),
  );
});

await test('DNS gate rejects stale IPv4 and IPv6 addresses', async () => {
  const { matchesDns } = await import('./aws-release.mjs');
  const check = (v4, v6) =>
    matchesDns(
      'demo.example.org',
      '192.0.2.1',
      async () => v4,
      async () => v6,
    );
  assert.equal(await check(['192.0.2.1'], []), true);
  assert.equal(await check(['192.0.2.1', '192.0.2.2'], []), false);
  assert.equal(await check(['192.0.2.1'], ['::1']), false);
});
await test('host rollout passes only validated settings to bash', async () => {
  const { hostCommand } = await import('./aws-release.mjs');
  const ctx = {
    c: config,
    saved: { prefix: 'demo-test' },
    out: { DBHost: 'example.org', BucketName: 'demo-files' },
  };
  const command = hostCommand(ctx, 'example.org/demo@sha256:abcd');
  assert.match(command, /export DOMAIN=test.example.org/);
  assert.throws(() => hostCommand(ctx, 'invalid; echo'));
});

await test('host keeps blue serving until green passes both readiness and external verification', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync('bash', ['infra/test-rollout.sh']);
});

await test('healthy responses from a stale slot never confirm a release', async (t) => {
  const { verified } = await import('./aws-release.mjs');
  let revision = 'old';
  t.mock.method(globalThis, 'fetch', async (url) => ({
    url,
    ok: true,
    headers: new globalThis.Headers({ 'x-service-release': revision }),
    text: async () => '<html>',
  }));
  assert.equal(await verified(config, 'new'), false);
  revision = 'new';
  assert.equal(await verified(config, 'new'), true);
});

await test('missing local manifest cannot silently duplicate a deployment', async () => {
  const { checkTarget } = await import('./deploy-aws.mjs');
  const saved = createDeployment(config);
  const aws = () => [{ StackId: 'existing', Tags: [{ Key: 'Deployment', Value: saved.target }] }];
  assert.throws(() => checkTarget(saved, aws), /manifest/);
  saved.pending = { core: 'existing' };
  checkTarget(saved, aws);
});
await test('reviewed in-place updates pin the stack, change set and updated inventory', async () => {
  const { updateStack } = await import('./aws-update.mjs');
  const saved = createDeployment(config);
  const name = saved.prefix + '-storage';
  const id = 'arn:aws:cloudformation:us-east-1:123456789012:stack/' + name + '/original';
  const stack = {
    StackId: id,
    StackName: name,
    StackStatus: 'CREATE_COMPLETE',
    CreationTime: 'now',
    Tags: Object.entries(saved.tags).map(([Key, Value]) => ({ Key, Value })),
    Parameters: [{ ParameterKey: 'Prefix' }],
  };
  const rows = [
    { LogicalResourceId: 'Bucket', ResourceType: 'AWS::S3::Bucket', PhysicalResourceId: 'owned' },
  ];
  const { recordStack } = await import('./aws-deployment.mjs');
  recordStack(saved, 'storage', id, stack, rows);
  const change = { Action: 'Modify', Replacement: 'False', LogicalResourceId: 'Bucket' };
  const plan = {
    StackId: id,
    ChangeSetId: 'reviewed',
    ExecutionStatus: 'AVAILABLE',
    Status: 'CREATE_COMPLETE',
    Changes: [{ ResourceChange: change }],
  };
  let executed = 0;
  function aws(service, action) {
    if (action === 'describe-stacks') return { Stacks: [stack] };
    if (action === 'list-stack-resources') return { StackResourceSummaries: rows };
    if (action === 'create-change-set') return { Id: 'reviewed' };
    if (action === 'describe-change-set') return plan;
    if (action === 'execute-change-set') {
      executed++;
      plan.ExecutionStatus = 'EXECUTE_COMPLETE';
      stack.StackStatus = 'UPDATE_COMPLETE';
      stack.LastUpdatedTime = 'later';
      stack.ChangeSetId = 'reviewed';
    } else if (action !== 'wait') throw Error(action);
    return {};
  }
  const run = (approve) =>
    updateStack(
      { update: 'storage', approve },
      saved,
      aws,
      () => undefined,
      () => undefined,
      template('storage', false),
    );
  run();
  assert.throws(() => run('other'));
  change.Replacement = 'Conditional';
  assert.throws(() => run('reviewed'));
  assert.equal(executed, 0);
  change.Replacement = 'False';
  run('reviewed');
  assert.equal(executed, 1);
  assert.equal(saved.stacks.storage.updated, 'later');
});
