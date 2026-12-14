import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (!existsSync('.env')) {
  const template = readFileSync('env.example', 'utf8');
  writeFileSync(
    '.env',
    template.replace(
      'BETTER_AUTH_SECRET=',
      'BETTER_AUTH_SECRET=' + randomBytes(32).toString('hex'),
    ),
    { flag: 'wx', mode: 0o600 },
  );
}
