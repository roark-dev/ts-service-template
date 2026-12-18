import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inventory } from './aws-deployment.mjs';

function cli(profile, region) {
  if (
    process.env.AWS_ACCESS_KEY_ID ||
    process.env.AWS_SESSION_TOKEN ||
    process.env.AWS_WEB_IDENTITY_TOKEN_FILE
  )
    throw Error('Clear ambient AWS credentials and use a named profile.');
  return (...args) => {
    try {
      const result = execFileSync(
        'aws',
        ['--profile', profile, '--region', region, '--output', 'json', '--no-cli-pager', ...args],
        { encoding: 'utf8', stdio: 'pipe', maxBuffer: 8 * 1024 * 1024 },
      );
      return result.trim() ? JSON.parse(result) : {};
    } catch (error) {
      const message = String(error.stderr ?? error.message).trim();
      if (
        args[1] === 'describe-stacks' &&
        message.includes('(ValidationError)') &&
        message.endsWith('Stack with id ' + args[3] + ' does not exist')
      )
        return { Stacks: [] };
      throw Error(message, { cause: error });
    }
  };
}

const policies = new Map([
  ['AWS::S3::Bucket', 'Retain'],
  ['AWS::RDS::DBInstance', 'Snapshot'],
  ['AWS::SecretsManager::Secret', 'Retain'],
  ['AWS::ECR::Repository', 'Retain'],
]);

export function teardown(
  argv,
  client,
  log = (...parts) => process.stdout.write(parts.join(' ') + '\n'),
  read = readFileSync,
) {
  const options = Object.fromEntries(
    ['profile', 'account', 'region', 'project', 'stage', 'confirm', 'manifest'].map((k) => [
      k,
      { type: 'string' },
    ]),
  );
  const {
    values: { profile, account, region, project, stage, confirm, manifest },
  } = parseArgs({ args: argv, options });
  if (
    !profile ||
    !/^\d{12}$/.test(account ?? '') ||
    !/^[a-z]{2}-[a-z]+-\d+$/.test(region ?? '') ||
    ![project, stage].every((s) => /^[a-z][a-z0-9-]*$/.test(s ?? ''))
  )
    throw Error('Supply --profile, --account, --region, --project and --stage.');
  if (!manifest) throw Error('Missing --manifest from deployment');
  const target = [account, region, project, stage].join('/');
  const saved = JSON.parse(read(manifest, 'utf8'));
  const { prefix } = saved;
  if (
    saved.target !== target ||
    !new RegExp('^' + project + '-' + stage + '-[a-f0-9]{12}$').test(prefix)
  )
    throw Error('Manifest target mismatch');
  const confirmation = target + '/' + prefix;
  if (confirm !== undefined && confirm !== confirmation)
    throw Error('Confirmation must match ' + confirmation);
  const aws = client ?? cli(profile, region);
  const identity = () => {
    if (aws('sts', 'get-caller-identity').Account !== account) throw Error('Wrong AWS account');
  };
  identity();
  log(confirm ? 'Teardown' : 'Read-only plan', confirmation);
  const ids = [];
  const protectedDbs = [];
  function inspect(layer) {
    const expected = saved.stacks[layer];
    if (!expected?.id || !expected.created || !expected.resources?.length)
      throw Error('Missing stack record for ' + layer);
    const name = prefix + '-' + layer;
    const stacks = aws('cloudformation', 'describe-stacks', '--stack-name', name).Stacks;
    if (stacks.length === 0) {
      log(name, 'absent');
      return undefined;
    }
    const [stack] = stacks;
    const id = stack.StackId;
    if (
      stacks.length !== 1 ||
      id !== expected.id ||
      stack.CreationTime !== expected.created ||
      stack.LastUpdatedTime ||
      stack.ParentId ||
      !stack.Tags?.some((tag) => tag.Key === 'DeploymentPrefix' && tag.Value === prefix) ||
      stack.StackName !== name ||
      !id.startsWith('arn:aws:cloudformation:' + region + ':' + account + ':stack/' + name + '/') ||
      !stack.Tags?.some((tag) => tag.Key === 'Deployment' && tag.Value === target)
    )
      throw Error('Ownership mismatch for ' + name);
    if (stack.EnableTerminationProtection || stack.StackStatus !== 'CREATE_COMPLETE')
      throw Error('Review stack status and termination protection for ' + name);
    const cf = (action) => aws('cloudformation', action, '--stack-name', id);
    const body = cf('get-template').TemplateBody;
    const resources = (typeof body === 'string' ? JSON.parse(body) : body).Resources;
    log(id);
    for (const resource of Object.values(resources)) {
      const policy = policies.get(resource.Type);
      if (policy && resource.DeletionPolicy !== policy)
        throw Error(resource.Type + ' requires ' + policy);
    }
    const rows = cf('list-stack-resources').StackResourceSummaries;
    if (JSON.stringify(inventory(rows)) !== JSON.stringify(expected.resources))
      throw Error('Resource inventory changed for ' + name);
    for (const r of rows) {
      const resource = resources[r.LogicalResourceId];
      if (resource?.Type !== r.ResourceType)
        throw Error('Unexpected resource ' + r.LogicalResourceId);
      log(resource.DeletionPolicy ?? 'Delete', r.ResourceType, r.PhysicalResourceId);
      if (r.ResourceType === 'AWS::RDS::DBInstance') {
        const [db] = aws(
          'rds',
          'describe-db-instances',
          '--db-instance-identifier',
          r.PhysicalResourceId,
        ).DBInstances;
        if (db.DeletionProtection !== false) protectedDbs.push(r.PhysicalResourceId);
      }
    }
    return id;
  }
  for (const layer of ['access', 'storage', 'core']) {
    const id = inspect(layer);
    if (id) ids.push({ id, layer });
  }
  if (!ids.length) return;
  log(
    'Remove Cloudflare records before releasing the IP. Retained resources and snapshots may incur charges.',
  );
  if (protectedDbs.length) {
    const reason = 'Review RDS deletion protection for ' + protectedDbs.join(', ');
    if (confirm) throw Error(reason);
    log(reason);
  }
  if (!confirm) {
    log('To delete, rerun with --confirm ' + confirmation);
    return;
  }
  for (const { id, layer } of ids) {
    identity();
    if (inspect(layer) !== id || protectedDbs.length)
      throw Error('Deployment changed during teardown');
    aws('cloudformation', 'delete-stack', '--stack-name', id);
    aws('cloudformation', 'wait', 'stack-delete-complete', '--stack-name', id);
    log('Deleted', id);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    teardown(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
