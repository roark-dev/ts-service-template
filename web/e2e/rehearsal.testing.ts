import { randomUUID } from 'node:crypto';
import { chromium, type Browser } from '@playwright/test';

export const launch = () => chromium.launch();

export async function testSession(browser: Browser, origin: string) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.goto(origin);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const id = randomUUID();
  const password = randomUUID();
  const credentials = async () => {
    await page.getByLabel('Email address').fill(id + '@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill(password);
  };
  await button('Create an account').click();
  await credentials();
  await button('Create account').click();
  await page.getByLabel('Task title').fill('Cutover ' + id);
  await button('Add task').click();
  const task = page.getByRole('link', { name: new RegExp(id) });
  const href = await task.getAttribute('href');
  if (!href) throw Error('Missing task');
  await button('Sign out').click();
  await credentials();
  await button('Sign in').click();
  const verify = async () => {
    if ((await task.getAttribute('href')) !== href) throw Error('Task changed');
  };
  await verify();
  return async () => {
    await page.goto(origin + '/tasks');
    await verify();
  };
}
