import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { resolve4, resolve6 } from 'node:dns/promises';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

async function until(description, check, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return;
    await sleep(5000);
  }
  throw Error(
    'Timed out waiting for ' + description + '. Check the deployment and retry the same command.',
  );
}

// PostgreSQL SCRAM-SHA-256 for the generated ASCII-only role passwords.
// Errors can log the entire SQL batch. Never interpolate a plaintext credential.
export function bootstrapSql(passwordFor) {
  return readFileSync('infra/bootstrap.sql', 'utf8').replace(
    /__(API|MIGRATOR)_PASSWORD__/g,
    (_, role) => {
      const password = passwordFor(role.toLowerCase());
      if (typeof password !== 'string' || !/^[a-zA-Z0-9]{48}$/.test(password))
        throw Error('Unexpected database credential format');
      const salt = randomBytes(16);
      const iterations = 4096;
      const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
      const key = (label) => createHmac('sha256', salted).update(label).digest();
      const stored = createHash('sha256').update(key('Client Key')).digest('base64');
      const server = key('Server Key').toString('base64');
      return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${stored}:${server}`;
    },
  );
}

async function bootstrap({ c, aws, out, saved }) {
  const { default: pg } = await import('pg');
  const get = (id) => aws('secretsmanager', 'get-secret-value', '--secret-id', id).SecretString;
  const master = JSON.parse(get(out.MasterSecret));
  const sql = bootstrapSql((role) => get(saved.prefix + '/' + role));
  const response = await globalThis.fetch(
    'https://truststore.pki.rds.amazonaws.com/' + c.region + '/' + c.region + '-bundle.pem',
  );
  if (!response.ok) throw Error('Cannot download RDS CA');
  const ssl = { ca: await response.text(), servername: out.DBHost, rejectUnauthorized: true };
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const params = { host: [out.DBHost], portNumber: ['5432'], localPortNumber: [String(port)] };
  const tunnel = spawn(
    'aws',
    [
      '--profile',
      c.profile,
      '--region',
      c.region,
      'ssm',
      'start-session',
      '--target',
      out.Instance,
      '--document-name',
      'AWS-StartPortForwardingSessionToRemoteHost',
      '--parameters',
      JSON.stringify(params),
    ],
    { stdio: 'inherit', detached: true },
  );
  function close() {
    try {
      if (tunnel.pid) process.kill(-tunnel.pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  process.once('exit', close);
  try {
    await until(
      'SSM database tunnel',
      async () => {
        if (tunnel.exitCode !== null) throw Error('Session Manager tunnel exited');
        const db = new pg.Client({
          user: master.username,
          password: master.password,
          host: '127.0.0.1',
          port,
          database: 'app',
          ssl,
          connectionTimeoutMillis: 10000,
        });
        try {
          await db.connect();
          await db.query(sql);
          return true;
        } catch (error) {
          if (error.code === 'ECONNREFUSED') return false;
          throw Error(
            'Database bootstrap failed: ' + (error.code ?? 'check TLS and connectivity'),
            { cause: error },
          );
        } finally {
          await db.end();
        }
      },
      12,
    );
  } finally {
    process.off('exit', close);
    close();
  }
}

function publish({ c, aws, out, image, saved }) {
  const tag = randomUUID();
  const remote = out.Repository + ':' + tag;
  const registry = out.Repository.split('/')[0];
  if (
    registry !== c.account + '.dkr.ecr.' + c.region + '.amazonaws.com' ||
    out.Repository !== registry + '/' + saved.prefix
  )
    throw Error('Unexpected image repository');
  const host =
    process.env.DOCKER_HOST ||
    execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {
      encoding: 'utf8',
    }).trim();
  if (!host.startsWith('unix://')) throw Error('Use a local Docker daemon');
  const config = mkdtempSync(join(tmpdir(), 'service-ecr-'));
  const docker = (args, input) =>
    execFileSync('docker', ['--config', config, '--host', host, ...args], {
      input,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  try {
    const token = aws('ecr', 'get-authorization-token').authorizationData[0].authorizationToken;
    docker(
      ['login', '--username', 'AWS', '--password-stdin', registry],
      Buffer.from(token, 'base64').toString().slice(4),
    );
    docker(['tag', image, remote]);
    docker(['push', remote]);
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
  const digest = aws(
    'ecr',
    'describe-images',
    '--repository-name',
    saved.prefix,
    '--image-ids',
    'imageTag=' + tag,
  ).imageDetails[0].imageDigest;
  if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw Error('Invalid ECR digest');
  return out.Repository + '@' + digest;
}

export function hostCommand({ c, out, saved }, image, releaseId = randomUUID()) {
  const env = {
    DOMAIN: c.domain,
    RELEASE_ID: releaseId,
    WWW: String(c.www),
    IMAGE: image,
    DB_HOST: out.DBHost,
    FILE_BUCKET: out.BucketName,
    AWS_REGION: c.region,
    PREFIX: saved.prefix,
  };
  const exports = Object.entries(env).map(([key, value]) => {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9.:/@-]+$/.test(value))
      throw Error('Invalid host setting ' + key);
    return 'export ' + key + '=' + value;
  });
  const script = readFileSync('infra/host.sh', 'utf8');
  return [...exports, "bash <<'SERVICE_RELEASE'", script, 'SERVICE_RELEASE'].join('\n');
}

async function rollout(ctx, image) {
  const { aws, out, log } = ctx;
  const releaseId = randomUUID();
  let confirmed = false;
  const send = (command) =>
    aws(
      'ssm',
      'send-command',
      '--instance-ids',
      out.Instance,
      '--document-name',
      'AWS-RunShellScript',
      '--parameters',
      JSON.stringify({ commands: [command], executionTimeout: ['1200'] }),
    ).Command.CommandId;
  const id = send(hostCommand(ctx, image, releaseId));
  log('SSM release command', id);
  await until(
    'host release',
    async () => {
      const invocation = aws(
        'ssm',
        'list-command-invocations',
        '--command-id',
        id,
        '--instance-id',
        out.Instance,
        '--details',
      ).CommandInvocations[0];
      const status = invocation?.Status;
      if (status === 'InProgress' && !confirmed && (await verified(ctx.c, releaseId))) {
        log('Confirming public HTTPS', send('touch /opt/service/verified-' + releaseId));
        confirmed = true;
      }
      if (!status || ['Pending', 'InProgress', 'Delayed'].includes(status)) return false;
      if (status !== 'Success' || !confirmed)
        throw Error(
          'SSM release ' + id + ' ' + status + '. Inspect the invocation before retrying.',
        );
      if (
        invocation.CommandPlugins?.some((plugin) =>
          plugin.Output?.includes('WARNING: release committed'),
        )
      )
        log('Warning: release committed but cleanup failed. Inspect SSM command', id);
      return true;
    },
    245,
  );
}

export async function matchesDns(name, ip, ipv4 = resolve4, ipv6 = resolve6) {
  try {
    const addresses = await ipv4(name);
    const v6 = await ipv6(name).catch((error) => {
      if (error.code === 'ENODATA') return [];
      throw error;
    });
    return addresses.length === 1 && addresses[0] === ip && !v6.length;
  } catch {
    return false;
  }
}

const request = (path) =>
  globalThis.fetch(path, {
    redirect: 'manual',
    signal: globalThis.AbortSignal.timeout(8000),
  });

export async function release(ctx) {
  const { saved, aws, out, persist, log } = ctx;
  log('Waiting for Systems Manager', out.Instance);
  await until(
    'Systems Manager',
    () =>
      aws(
        'ssm',
        'describe-instance-information',
        '--filters',
        'Key=InstanceIds,Values=' + out.Instance,
      ).InstanceInformationList[0]?.PingStatus === 'Online',
  );
  if (!saved.initialized) {
    await bootstrap(ctx);
    saved.initialized = true;
    persist();
  }
  return releaseImage(ctx);
}

// CI can only enter here, after manual database initialization.
export async function releaseImage(ctx) {
  const { c, saved, aws, out, persist, log } = ctx;
  const image = publish(ctx);
  if (persist) {
    saved.published ??= [];
    saved.published.push(image.split('@')[1]);
    persist();
  }
  log('Waiting for DNS only records at', out.PublicIP);
  await until(
    'DNS',
    async () =>
      (await matchesDns(c.domain, out.PublicIP)) &&
      (!c.www || (await matchesDns('www.' + c.domain, out.PublicIP))),
  );
  if (aws('sts', 'get-caller-identity').Account !== c.account) throw Error('AWS account changed');
  await rollout(ctx, image);
  const url = 'https://' + c.domain;
  if (persist) {
    saved.previousImage = saved.image;
    saved.image = image;
    persist();
  }
  log('Verified', url, image, 'bucket', out.BucketName);
}

export async function verified(c, releaseId) {
  const url = 'https://' + c.domain;
  try {
    const health = await request(url + '/health');
    if (!health.ok || health.headers.get('x-service-release') !== releaseId) return false;
    const page = await globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(8000) });
    if (
      !page.ok ||
      page.headers.get('x-service-release') !== releaseId ||
      new globalThis.URL(page.url).origin !== url ||
      !(await page.text()).includes('<html')
    )
      return false;
    if (
      c.www &&
      (await request('https://www.' + c.domain + '/health')).headers.get('location') !==
        url + '/health'
    )
      return false;
    return true;
  } catch {
    return false;
  }
}
