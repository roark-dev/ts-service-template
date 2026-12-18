import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { releaseTarget, runCI } from './ci-aws.mjs';

const fail = () => assert.fail('unexpected release');
const c = {
  account: '123456789012',
  region: 'us-east-1',
  domain: 'example.org',
  www: true,
  disposable: false,
};
const saved = { prefix: 'demo-prod-123456abcdef', initialized: true };
const out = {
  Instance: 'i-1234567890abcdef0',
  DBHost: 'db.test.us-east-1.rds.amazonaws.com',
  BucketName: saved.prefix + '-files',
  PublicIP: '192.0.2.1',
  MasterSecret: 'private',
};
const target = releaseTarget(c, saved, out);
const env = {
  GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main',
  DEPLOY_ENABLED: 'true',
  DEPLOY_TARGET: JSON.stringify(target),
  AWS_REGION: c.region,
};

await test('only an initialized persistent deployment can export a release target', () => {
  assert.equal(env.DEPLOY_TARGET.includes('private'), false);
  assert.throws(() => releaseTarget({ ...c, disposable: true }, saved, out));
  assert.throws(() => releaseTarget(c, { ...saved, initialized: false }, out));
});
await test('reject disabled, pull requests, other branches and mismatched AWS identities', async () => {
  for (const override of [
    { DEPLOY_ENABLED: 'false' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/topic' },
    { AWS_REGION: 'us-west-2' },
    { DEPLOY_TARGET: '{}' },
  ]) {
    await assert.rejects(runCI({ ...env, ...override }, fail, fail), /deployment|target/i);
  }
  await assert.rejects(
    runCI(env, () => ({ Account: '000000000000' }), fail),
    /account/i,
  );
});
await test('release only the tested image to the configured host', async () => {
  const calls = [];
  await runCI(
    env,
    (...args) => {
      calls.push(args);
      return { Account: c.account };
    },
    async (ctx) => {
      assert.equal(ctx.image, 'ts-service-template-ci');
      assert.equal(ctx.out.Instance, out.Instance);
      assert.equal(
        ctx.out.Repository,
        '123456789012.dkr.ecr.us-east-1.amazonaws.com/' + saved.prefix,
      );
      assert.equal(ctx.c.www, true);
      calls.push('release');
    },
  );
  assert.deepEqual(calls, [['sts', 'get-caller-identity'], 'release']);
});
await test('only the gated main job can request OIDC and it waits for CI', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const [checks, deploy] = workflow.split('\n  deploy:\n');
  assert.doesNotMatch(checks, /id-token: write/);
  assert.match(deploy, /needs: \[static, unit, e2e, docker\]/);
  assert.match(
    deploy,
    /github.event_name == 'push' && github.ref == 'refs\/heads\/main' && vars.DEPLOY_ENABLED == 'true'/,
  );
  assert.doesNotMatch(workflow, /teardown|deploy:aws|test:aws:offline/);
});
