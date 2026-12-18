import { execFileSync } from 'node:child_process';
import process from 'node:process';

export function cli(profile, region) {
  if (
    process.env.AWS_ACCESS_KEY_ID ||
    process.env.AWS_SESSION_TOKEN ||
    process.env.AWS_WEB_IDENTITY_TOKEN_FILE
  )
    throw Error('Clear ambient AWS credentials and use a named profile.');
  return client(['--profile', profile], region);
}

export function actionsCli(region) {
  if (
    process.env.GITHUB_ACTIONS !== 'true' ||
    !process.env.AWS_SESSION_TOKEN ||
    !process.env.AWS_ACCESS_KEY_ID ||
    !process.env.AWS_SECRET_ACCESS_KEY
  )
    throw Error('Temporary GitHub Actions credentials required');
  return client([], region);
}

function client(profileArgs, region) {
  return (...args) => {
    try {
      const result = execFileSync(
        'aws',
        [...profileArgs, '--region', region, '--output', 'json', '--no-cli-pager', ...args],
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
