import { isIPv4 } from 'node:net';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { actionsCli } from './aws-cli.mjs';
import { releaseImage } from './aws-release.mjs';

const log = (...parts) => process.stdout.write(parts.join(' ') + '\n');
// Only non-secret coordinates of an already verified, persistent release.
export function releaseTarget(c, saved, out) {
  if (c.disposable || !saved.initialized)
    throw Error('A persistent, initialized deployment is required');
  return {
    account: c.account,
    region: c.region,
    domain: c.domain,
    www: c.www,
    prefix: saved.prefix,
    instance: out.Instance,
    dbHost: out.DBHost,
    ip: out.PublicIP,
  };
}

export async function runCI(env, client, deploy = releaseImage) {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_EVENT_NAME !== 'push' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.DEPLOY_ENABLED !== 'true'
  )
    throw Error('Deployment disabled outside enabled main pushes');
  const { account, region, domain, www, prefix, instance, dbHost, ip } = JSON.parse(
    env.DEPLOY_TARGET || '{}',
  );
  if (
    !/^\d{12}$/.test(account) ||
    region !== env.AWS_REGION ||
    !/^[a-z]{2}-[a-z]+-\d+$/.test(region) ||
    !/^[a-z][a-z0-9-]+-[a-f0-9]{12}$/.test(prefix) ||
    !/^i-[a-f0-9]{17}$/.test(instance) ||
    typeof www !== 'boolean' ||
    !isIPv4(ip) ||
    !/^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(domain) ||
    !/^[a-z0-9.-]+\.rds\.amazonaws\.com$/.test(dbHost)
  )
    throw Error('Invalid deployment target');
  const aws = client ?? actionsCli(region);
  if (aws('sts', 'get-caller-identity').Account !== account) throw Error('Wrong AWS account');
  const out = {
    Instance: instance,
    DBHost: dbHost,
    PublicIP: ip,
    BucketName: prefix + '-files',
    Repository: account + '.dkr.ecr.' + region + '.amazonaws.com/' + prefix,
  };
  await deploy({
    c: { account, region, domain, www },
    saved: { prefix },
    out,
    aws,
    image: 'ts-service-template-ci',
    log,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCI(process.env).catch((error) => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}
