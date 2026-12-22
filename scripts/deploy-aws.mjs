import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { cli } from './aws-cli.mjs';
import { createDeployment, dataResources, imageId, recordStack } from './aws-deployment.mjs';
import { release } from './aws-release.mjs';
import { updateStack } from './aws-update.mjs';
import { releaseTarget } from './ci-aws.mjs';

const log = (...parts) => process.stdout.write(parts.join(' ') + '\n');
const layers = ['core', 'storage', 'access'];
export function configure(argv) {
  const options = Object.fromEntries(
    [
      'profile',
      'account',
      'domain',
      'project',
      'stage',
      'region',
      'manifest',
      'backup-days',
      'update',
      'approve',
    ].map((k) => [k, { type: 'string' }]),
  );
  for (const name of ['disposable', 'plan', 'yes', 'www']) options[name] = { type: 'boolean' };
  const { values: v } = parseArgs({ args: argv, options });
  const {
    profile,
    account,
    domain,
    project,
    stage = 'prod',
    region = 'us-east-1',
    disposable = false,
  } = v;
  if (
    !profile ||
    !/^\d{12}$/.test(account ?? '') ||
    !/^[a-z]{2}-[a-z]+-\d+$/.test(region) ||
    !project
  )
    throw Error('Supply --profile, --account, --project and --domain with a valid region');
  if (
    !domain ||
    domain.length > 249 ||
    !domain.includes('.') ||
    !domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    !/[a-z]$/.test(domain)
  )
    throw Error('Expected a lowercase public DNS hostname');
  if (disposable && stage !== 'test') throw Error('Only --stage test supports --disposable');
  const days = Number(v['backup-days'] ?? (disposable ? 1 : 7));
  if (!Number.isInteger(days) || days < 1 || days > 35) throw Error('Invalid backup retention');
  const manifest =
    v.manifest ??
    join(homedir(), '.config', 'ts-service-template', account, region, project, stage + '.json');
  const config = {
    ...v,
    profile,
    account,
    region,
    project,
    stage,
    disposable,
    manifest,
    days,
    www: v.www ?? false,
  };
  if (
    (v.update !== undefined && (!layers.includes(v.update) || v.plan)) ||
    (v.approve !== undefined && (!v.update || !v.approve))
  )
    throw Error('Use --update core, storage or access, optionally with --approve ARN');
  createDeployment(config);
  if (
    project.endsWith('-') ||
    stage.endsWith('-') ||
    project.includes('--') ||
    stage.includes('--')
  )
    throw Error('Use single hyphens between slug components');
  return config;
}

export function template(layer, disposable) {
  const body = JSON.parse(
    readFileSync(new globalThis.URL('../infra/' + layer + '.json', import.meta.url), 'utf8'),
  );
  if (disposable) {
    for (const r of Object.values(body.Resources)) {
      if (r.DeletionPolicy) r.DeletionPolicy = 'Delete';
      if (r.Type === 'AWS::RDS::DBInstance') r.Properties.DeletionProtection = false;
      if (r.Type === 'AWS::ECR::Repository') r.Properties.EmptyOnDelete = true;
    }
  }
  return body;
}

export function preflight(c, aws) {
  const identity = aws('sts', 'get-caller-identity');
  if (identity.Account !== c.account || identity.Arn?.endsWith(':root'))
    throw Error('Wrong AWS account or root identity');
  const options = aws(
    'rds',
    'describe-orderable-db-instance-options',
    '--engine',
    'postgres',
    '--db-instance-class',
    'db.t4g.micro',
  ).OrderableDBInstanceOptions;
  const versions = options
    .filter(
      (x) =>
        x.StorageType === 'gp3' &&
        x.SupportsStorageEncryption &&
        /^18[.]\d+$/.test(x.EngineVersion),
    )
    .map((x) => x.EngineVersion);
  if (!versions.length) throw Error('No orderable PostgreSQL 18 db.t4g.micro with encrypted gp3');
  return versions.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
}

export function provision(c, saved, aws, persist) {
  const outputs = {};
  saved.pending ??= {};
  for (const layer of layers) {
    const name = saved.prefix + '-' + layer;
    const existing = saved.stacks[layer];
    let id = existing?.id ?? saved.pending[layer];
    if (!id) {
      const values = { Prefix: saved.prefix };
      if (layer === 'core') {
        if (!saved.ami) {
          const path = '/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64';
          saved.ami = imageId(aws('ssm', 'get-parameter', '--name', path).Parameter.Value);
          persist();
        }
        Object.assign(values, {
          Image: imageId(saved.ami),
          EngineVersion: saved.engine,
          BackupDays: String(c.days),
        });
      }
      if (layer === 'access')
        Object.assign(values, { HostRole: outputs.RoleName, BucketName: outputs.BucketName });
      if (Object.values(values).some((v) => !v)) throw Error('Missing stack output for ' + name);
      const params = Object.entries(values).map(([ParameterKey, ParameterValue]) => ({
        ParameterKey,
        ParameterValue,
      }));
      const tags = Object.entries(saved.tags).map(([Key, Value]) => ({ Key, Value }));
      if (aws('sts', 'get-caller-identity').Account !== c.account)
        throw Error('AWS account changed');
      id = aws(
        'cloudformation',
        'create-stack',
        '--stack-name',
        name,
        '--template-body',
        JSON.stringify(template(layer, c.disposable)),
        '--parameters',
        JSON.stringify(params),
        '--tags',
        JSON.stringify(tags),
        '--capabilities',
        'CAPABILITY_NAMED_IAM',
        '--client-request-token',
        name,
      ).StackId;
      saved.pending[layer] = id;
      persist();
    }
    if (!existing) aws('cloudformation', 'wait', 'stack-create-complete', '--stack-name', id);
    const [stack] = aws('cloudformation', 'describe-stacks', '--stack-name', id).Stacks;
    const rows = aws(
      'cloudformation',
      'list-stack-resources',
      '--stack-name',
      id,
    ).StackResourceSummaries;
    const checked = { ...saved, stacks: {} };
    recordStack(checked, layer, id, stack, rows, existing?.updated);
    if (layer === 'core') checked.stacks.core.data = dataResources(rows, aws);
    if (existing && !isDeepStrictEqual(existing, checked.stacks[layer]))
      throw Error('Inventory changed ' + name);
    if (!existing) {
      saved.stacks[layer] = checked.stacks[layer];
      saved.pending[layer] = undefined;
      persist();
    }
    for (const { OutputKey, OutputValue } of stack.Outputs ?? []) outputs[OutputKey] = OutputValue;
  }
  return outputs;
}

export function checkTarget(saved, aws) {
  const owned = new Set([
    ...Object.values(saved.stacks).map((s) => s.id),
    ...Object.values(saved.pending ?? {}),
  ]);
  const stacks = aws(
    'cloudformation',
    'describe-stacks',
    '--query',
    'Stacks[].{StackId:StackId,Tags:Tags}',
  );
  if (
    stacks.some(
      (s) =>
        s.Tags?.some((t) => t.Key === 'Deployment' && t.Value === saved.target) &&
        !owned.has(s.StackId),
    )
  )
    throw Error('Deployment already exists. Restore the original manifest before continuing.');
}

export async function main(args = process.argv.slice(2), beforeRelease) {
  const c = configure(args);
  const aws = cli(c.profile, c.region);
  const fresh = !existsSync(c.manifest);
  const saved = fresh ? createDeployment(c) : JSON.parse(readFileSync(c.manifest, 'utf8'));
  const target = [c.account, c.region, c.project, c.stage].join('/');
  if (
    saved.target !== target ||
    !new RegExp('^' + c.project + '-' + c.stage + '-[a-f0-9]{12}$').test(saved.prefix)
  )
    throw Error('Manifest target mismatch');
  for (const key of ['domain', 'www', 'disposable', 'days']) {
    if (!fresh && saved[key] !== c[key]) throw Error('Manifest settings differ: ' + key);
    saved[key] = c[key];
  }
  saved.tags.Disposable = String(c.disposable);
  const engine = preflight(c, aws);
  checkTarget(saved, aws);
  saved.engine ??= engine;
  log(target, saved.prefix, c.domain, 'PostgreSQL', saved.engine, 'backup days', c.days);
  log('Manifest', c.manifest);
  log(
    fresh
      ? 'Create VPC, public IPv4, t3.small, private RDS db.t4g.micro, S3, IAM, secrets and ECR. Charges apply.'
      : 'Resume creation or release on the recorded stacks.',
  );
  if (c.disposable)
    log(
      'Disposable test. Purge deletes the database, secrets and images without a recovery snapshot.',
    );
  const write = (path) =>
    writeFileSync(path, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  function persist() {
    const tmp = c.manifest + '.' + randomUUID();
    write(tmp);
    renameSync(tmp, c.manifest);
  }
  if (c.update) return updateStack(c, saved, aws, persist, log, template(c.update, c.disposable));
  if (c.plan) return;
  execFileSync('session-manager-plugin', ['--version']);
  execFileSync('docker', ['info'], { stdio: 'ignore' });
  if (!c.yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if ((await rl.question('Type the target account number to continue: ')) !== c.account)
        throw Error('Cancelled');
    } finally {
      rl.close();
    }
  }
  const image = saved.prefix + ':' + randomUUID();
  execFileSync(
    'docker',
    ['build', '--provenance=false', '--platform', 'linux/amd64', '-t', image, '.'],
    {
      stdio: 'inherit',
    },
  );
  execFileSync('bash', ['infra/smoke.sh', image], { stdio: 'inherit' });
  mkdirSync(dirname(c.manifest), { recursive: true, mode: 0o700 });
  if (fresh) write(c.manifest);
  checkTarget(saved, aws);
  const out = provision(c, saved, aws, persist);
  if (beforeRelease) await beforeRelease({ c, saved, aws, out, persist });
  else log('Cloudflare DNS only, Auto TTL. Add A', c.domain, '→', out.PublicIP);
  if (c.www) log('CNAME www.' + c.domain, '→', c.domain);
  await release({ c, saved, aws, persist, out, image, log });
  if (!c.disposable)
    log('Optional GitHub DEPLOY_TARGET', JSON.stringify(releaseTarget(c, saved, out)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}
