import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { cli } from './aws-cli.mjs';
import { dataResources, inventory } from './aws-deployment.mjs';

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
    values: { profile, account, region, project, stage, confirm, manifest, purge = false },
  } = parseArgs({ args: argv, options: { ...options, purge: { type: 'boolean' } } });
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
  if (purge && (stage !== 'test' || saved.disposable !== true))
    throw Error('Purge requires a disposable test deployment');
  if (saved.disposable && confirm && !purge) throw Error('Disposable deployment requires --purge');
  const confirmation = (purge ? 'purge/' : '') + target + '/' + prefix;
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
      stack.LastUpdatedTime !== expected.updated ||
      stack.ParentId ||
      (saved.disposable &&
        !stack.Tags?.some((tag) => tag.Key === 'Disposable' && tag.Value === 'true')) ||
      !stack.Tags?.some((tag) => tag.Key === 'DeploymentPrefix' && tag.Value === prefix) ||
      stack.StackName !== name ||
      !id.startsWith('arn:aws:cloudformation:' + region + ':' + account + ':stack/' + name + '/') ||
      !stack.Tags?.some((tag) => tag.Key === 'Deployment' && tag.Value === target)
    )
      throw Error('Ownership mismatch for ' + name);
    if (
      stack.EnableTerminationProtection ||
      stack.StackStatus !== (expected.updated ? 'UPDATE_COMPLETE' : 'CREATE_COMPLETE')
    )
      throw Error('Review stack status and termination protection for ' + name);
    const cf = (action) => aws('cloudformation', action, '--stack-name', id);
    const body = cf('get-template').TemplateBody;
    const resources = (typeof body === 'string' ? JSON.parse(body) : body).Resources;
    log(id);
    for (const resource of Object.values(resources)) {
      const policy = policies.get(resource.Type);
      if (policy && resource.DeletionPolicy !== (saved.disposable ? 'Delete' : policy))
        throw Error(resource.Type + ' requires ' + policy);
    }
    const rows = cf('list-stack-resources').StackResourceSummaries;
    if (JSON.stringify(inventory(rows)) !== JSON.stringify(expected.resources))
      throw Error('Resource inventory changed for ' + name);
    if (layer === 'core') {
      const current = dataResources(rows, aws);
      if (current.root !== expected.data?.root || current.database !== expected.data?.database)
        throw Error('Database or EC2 disk identity changed');
    }
    for (const r of rows) {
      const resource = resources[r.LogicalResourceId];
      if (resource?.Type !== r.ResourceType)
        throw Error('Unexpected resource ' + r.LogicalResourceId);
      log(resource.DeletionPolicy ?? 'Delete', r.ResourceType, r.PhysicalResourceId);
      if (purge && r.ResourceType === 'AWS::S3::Bucket') {
        const params = [
          '--bucket',
          r.PhysicalResourceId,
          '--expected-bucket-owner',
          account,
          '--max-items',
          '1',
        ];
        const objects = aws('s3api', 'list-object-versions', ...params);
        const uploads = aws('s3api', 'list-multipart-uploads', ...params);
        if (objects.Versions?.length || objects.DeleteMarkers?.length || uploads.Uploads?.length)
          throw Error('Review nonempty bucket before purge: ' + r.PhysicalResourceId);
      }
      if (purge && r.ResourceType === 'AWS::ECR::Repository') {
        const images = aws(
          'ecr',
          'describe-images',
          '--repository-name',
          r.PhysicalResourceId,
        ).imageDetails;
        if (images.some((image) => !saved.published?.includes(image.imageDigest)))
          throw Error('Unrecorded ECR image. Review before purge.');
      }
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
  if (saved.disposable)
    log(
      'Disposable data will be deleted without snapshots. S3 must be empty. Use --purge for a purge preview.',
    );
  if (!confirm) {
    if (saved.disposable && !purge) return;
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
