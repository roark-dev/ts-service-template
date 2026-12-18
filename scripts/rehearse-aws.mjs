import { spawn } from 'node:child_process';
import { Resolver, resolve4 } from 'node:dns/promises';
import { existsSync, readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { cli } from './aws-cli.mjs';
import { matchesDns } from './aws-release.mjs';
import { configure, main } from './deploy-aws.mjs';

const log = (line) => process.stdout.write(line + '\n');
export function sandbox(c, zone) {
  if (
    !c.disposable ||
    c.stage !== 'test' ||
    c.www ||
    c.update ||
    zone.status !== 'active' ||
    !zone.name_servers?.length ||
    c.domain !== 'sandbox.' + zone.name
  )
    throw Error('Require disposable test at sandbox.<active zone> without www or updates');
}

function cloudflare(zone, token) {
  if (!/^[a-f0-9]{32}$/.test(zone ?? '') || !token) throw Error('Set CF_ZONE_ID and CF_API_TOKEN');
  return async (path, body) => {
    const res = await globalThis.fetch(
      'https://api.cloudflare.com/client/v4/zones/' + zone + path,
      {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(15000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    if (!res.ok) throw Error('Cloudflare HTTP ' + res.status);
    const data = await res.json();
    if (data.success !== true || !data.result || data.result_info?.total_pages > 1)
      throw Error('Incomplete Cloudflare response');
    return data.result;
  };
}

export async function ensureRecord(api, name, ip, saved) {
  const lookup = async (n) => {
    const list = await api('/dns_records?name=' + encodeURIComponent(n));
    if (!Array.isArray(list)) throw Error('Invalid record list');
    return list;
  };
  if ((await lookup('*' + name.slice(name.indexOf('.')))).length) throw Error('Wildcard conflict');
  const rows = await lookup(name);
  const expected = { name, type: 'A', content: ip, proxied: false, ttl: 1 };
  function verify(row) {
    if (!row?.id || Object.entries(expected).some(([k, v]) => row[k] !== v))
      throw Error('DNS record changed');
    return { ...expected, id: row.id };
  }
  if (saved) {
    if (rows.length !== 1 || !isDeepStrictEqual(verify(rows[0]), saved))
      throw Error('DNS ownership mismatch');
    return saved;
  }
  if (rows.length) throw Error('Existing DNS record conflict');
  if (!ip) return undefined;
  return verify(await api('/dns_records', expected));
}

export async function waitDns(authorities, local, pause = sleep, attempts = 480) {
  for (let i = 0; i < attempts; i++) {
    if ((await Promise.all(authorities.map((fn) => fn()))).every(Boolean)) {
      if (await local()) return;
      // Do not keep hitting the authoritative servers during negative caching.
      for (i++; i < attempts; i++) {
        await pause(5000);
        if ((await local()) && (await Promise.all(authorities.map((fn) => fn()))).every(Boolean))
          return;
      }
      break;
    }
    await pause(5000);
  }
  throw Error('DNS timeout. Keep the manifest and retry after checking the recorded A record.');
}

async function connectDns(api, zone, { c, saved, aws, out, persist }) {
  const resources = saved.stacks.core.resources;
  const physical = (key) => resources.find(([k]) => key === k)?.[2];
  if (
    !isIPv4(out.PublicIP) ||
    physical('Address') !== out.PublicIP ||
    physical('Host') !== out.Instance
  )
    throw Error('Unrecorded host or address');
  const { Addresses } = aws('ec2', 'describe-addresses', '--public-ips', out.PublicIP);
  if (
    Addresses.length !== 1 ||
    Addresses[0].InstanceId !== out.Instance ||
    !Addresses[0].Tags?.some(
      (t) => t.Key === 'aws:cloudformation:stack-id' && t.Value === saved.stacks.core.id,
    )
  )
    throw Error('Unexpected address association');
  saved.dns = await ensureRecord(api, c.domain, out.PublicIP, saved.dns);
  persist();
  const authorities = await Promise.all(
    zone.name_servers.map(async (ns) => {
      const resolver = new Resolver({ timeout: 2500, tries: 1 });
      resolver.setServers(await resolve4(ns));
      return () =>
        matchesDns(
          c.domain,
          out.PublicIP,
          resolver.resolve4.bind(resolver),
          resolver.resolve6.bind(resolver),
        );
    }),
  );
  log('Waiting up to 40 minutes for authoritative and local DNS');
  await waitDns(authorities, () => matchesDns(c.domain, out.PublicIP));
}

export function checkCutover(samples, first, last) {
  const changes = samples.filter((id, i) => i === 0 || id !== samples[i - 1]);
  if (!first || !last || first === last || !isDeepStrictEqual(changes, [first, last]))
    throw Error('Failed probe or unexpected release transition');
}

async function probe(origin) {
  try {
    const response = await globalThis.fetch(origin + '/health', {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(4000),
    });
    await response.body?.cancel();
    return response.status === 200 ? response.headers.get('x-service-release') : null;
  } catch {
    return null;
  }
}

export function startMonitor(aws, saved) {
  const core = saved.stacks.core;
  const host = core.resources.find(
    ([key, type]) => key === 'Host' && type === 'AWS::EC2::Instance',
  )?.[2];
  if (!host || !saved.disposable || !core.id) throw Error('Missing sandbox host');
  const instance = aws('ec2', 'describe-instances', '--instance-ids', host).Reservations[0]
    ?.Instances[0];
  if (
    instance?.InstanceId !== host ||
    !instance.Tags?.some((t) => t.Key === 'aws:cloudformation:stack-id' && t.Value === core.id)
  )
    throw Error('Unexpected host ownership');
  const script = readFileSync(new globalThis.URL('./observe-cutover.sh', import.meta.url), 'utf8');
  const id = aws(
    'ssm',
    'send-command',
    '--instance-ids',
    host,
    '--document-name',
    'AWS-RunShellScript',
    '--parameters',
    JSON.stringify({ commands: [script] }),
  ).Command.CommandId;
  log('SSM observation ' + id);
  return async () => {
    for (let i = 0; i < 90; i++) {
      const result = aws(
        'ssm',
        'get-command-invocation',
        '--command-id',
        id,
        '--instance-id',
        host,
      );
      if (result.Status === 'Success') {
        log(result.StandardOutputContent);
        if (!result.StandardOutputContent.includes('overlap=yes'))
          throw Error('Container overlap not observed');
        return;
      }
      if (!['InProgress', 'Pending', 'Delayed'].includes(result.Status))
        throw Error('Observation failed');
      await sleep(5000);
    }
    throw Error('Observation timed out');
  };
}

async function repeat(args, origin, first) {
  const samples = [first];
  const child = spawn(process.execPath, ['scripts/deploy-aws.mjs', ...args], { stdio: 'inherit' });
  const done = new Promise((resolve) => {
    child.once('error', () => resolve(1));
    child.once('close', (code) => resolve(code));
  });
  while (await Promise.race([done.then(() => false), sleep(3000, true)])) {
    const id = await probe(origin);
    samples.push(id);
    log(new Date().toISOString() + ' ' + (id ?? 'probe failed'));
  }
  if ((await done) !== 0) throw Error('Repeat deployment failed');
  const last = await probe(origin);
  checkCutover([...samples, last], first, last);
}

async function rehearse() {
  const args = [...process.argv.slice(2), '--yes'];
  const c = configure(args);
  if (!c.disposable || c.stage !== 'test' || c.update || c.www)
    throw Error('Use --disposable --stage test for rehearsals');
  const token = process.env.CF_API_TOKEN;
  delete process.env.CF_API_TOKEN;
  const api = cloudflare(process.env.CF_ZONE_ID, token);
  const zone = await api('');
  sandbox(c, zone);
  const read = () => JSON.parse(readFileSync(c.manifest, 'utf8'));
  const previous = existsSync(c.manifest) ? read() : undefined;
  await ensureRecord(api, c.domain, previous?.dns?.content, previous?.dns);
  if (c.plan) return main(args);
  const { launch, testSession } = await import('../web/e2e/rehearsal.testing.ts');
  const browser = await launch();
  try {
    await main(args, (ctx) => connectDns(api, zone, ctx));
    const initial = read();
    const origin = 'https://' + c.domain;
    const first = await probe(origin);
    if (!first) throw Error('Missing first release');
    const verify = await testSession(browser, origin);
    await ensureRecord(api, c.domain, initial.dns.content, initial.dns);
    const aws = cli(c.profile, c.region);
    const identity = aws('sts', 'get-caller-identity');
    if (identity.Account !== c.account || !identity.Arn || identity.Arn.endsWith(':root'))
      throw Error('Unexpected identity');
    const finish = startMonitor(aws, initial);
    await repeat(args, origin, first);
    if (!isDeepStrictEqual(initial.stacks, read().stacks)) throw Error('Infrastructure changed');
    await verify();
    await finish();
    log('Session and task survived. Review the manifest and DNS before separate teardown.');
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  rehearse().catch((error) => {
    process.stderr.write(error.message.split('\n')[0] + '\n');
    process.exitCode = 1;
  });
