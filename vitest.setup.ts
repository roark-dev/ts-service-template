// Safety interlock: tests must never run against a production environment.
// If the shell is misconfigured, fail loudly before a single test executes.
if (process.env.APP_ENV === 'production') {
  throw new Error('Refusing to run tests with APP_ENV=production.');
}
