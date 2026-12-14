import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Response } from '@playwright/test';

async function audit(page: Page) {
  const result = await new AxeBuilder({ page })
    .withRules([
      'color-contrast',
      'button-name',
      'label',
      'link-name',
      'input-button-name',
      'select-name',
    ])
    .analyze();
  expect(result.violations).toEqual([]);
}

// Measure each cold navigation, including route chunks and module preloads.
async function coldLoad(page: Page, path: string, text: string) {
  const scripts = new Map<string, Response>();
  const collect = (response: Response) => {
    if (
      response.request().resourceType() === 'script' ||
      /\.m?js$/.test(new URL(response.url()).pathname)
    )
      scripts.set(response.url(), response);
  };
  page.on('response', collect);
  const response = await page.goto(path, { waitUntil: 'networkidle' });
  page.off('response', collect);
  if (!response) throw new Error('Expected a document response');
  // Inspect the original HTML, without hydration data or client-side rendering.
  const html = await page.evaluate(
    (source) => {
      const document = new DOMParser().parseFromString(source, 'text/html');
      const inline = Array.from(document.scripts, (script) => script.textContent).join('\n');
      for (const script of Array.from(document.scripts)) script.remove();
      return { inline, text: document.body.textContent };
    },
    await response.text(),
  );
  expect(html.text).toContain(text);
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(scripts.size).toBeGreaterThan(0);
  const sizes = await Promise.all(
    [...scripts.values()].map(async (script) => gzipSync(await script.body()).byteLength),
  );
  const bytes = sizes.reduce((sum, size) => sum + size, gzipSync(html.inline).byteLength);
  process.stdout.write(path + ' ' + String(bytes) + ' gzip bytes\n');
  await test.step('Initial JS ' + path + ' = ' + String(bytes) + ' gzip bytes', async () => {
    expect(bytes).toBeLessThanOrEqual(200 * 1024);
  });
}

test('private task lifecycle and server-rendered deep links', async ({ page, browser }) => {
  const email = randomUUID() + '@example.org';
  const password = randomUUID();
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  // Routing disables the HTTP cache, so a previous route cannot hide shared chunks.
  await page.route('**/*', (route) => route.continue());
  await coldLoad(page, '/', 'Welcome back');
  await audit(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Use dark mode').click();
  await audit(page);
  await button('Create an account').click();
  await button('Create account').click();
  await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  async function credentials() {
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
  }
  await credentials();
  await button('Create account').click();
  await expect(page.getByRole('heading', { name: 'My tasks' })).toBeVisible();
  await button('Add task').click();
  await expect(page.getByText('Enter a task title.')).toBeVisible();
  await page.getByLabel('Task title').fill('Plan a trip');
  await button('Add task').click();
  const task = page.getByRole('link', { name: /Plan a trip/ });
  await expect(task).toBeVisible();
  await coldLoad(page, '/tasks', 'Plan a trip');
  await audit(page);
  await task.click();
  await button('Start task').click();
  await expect(button('Mark done')).toBeVisible();
  await coldLoad(page, page.url(), 'Plan a trip');
  await audit(page);
  const guest = await browser.newPage();
  await guest.goto(page.url());
  await expect(guest.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await guest.close();
  await button('Mark done').click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All tasks' }).click();
  await page.getByRole('tab', { name: 'Active' }).click();
  await expect(task).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(task).toBeVisible();
  await button('Sign out').click();
  await credentials();
  await button('Sign in').click();
  await expect(task).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone layout stays inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375);
  await audit(page);
});
