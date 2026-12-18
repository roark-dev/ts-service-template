import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import server from './dist/server/server.js';

const { URL, process, Headers, Request } = globalThis;
const app = express();
const origin = new URL(process.env.APP_ORIGIN).origin;
app.disable('x-powered-by');
app.use(
  express.static(fileURLToPath(new URL('./dist/client/', import.meta.url)), {
    index: false,
    redirect: false,
  }),
);
async function render(req, res) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined && !['host', 'connection', 'transfer-encoding'].includes(key)) {
      for (const item of [value].flat()) headers.append(key, item);
    }
  }
  const request = new Request(origin + req.originalUrl, {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req),
    duplex: 'half',
  });
  const response = await server.fetch(request);
  res.status(response.status);
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') res.setHeader(key, value);
  });
  for (const cookie of response.headers.getSetCookie()) res.append('set-cookie', cookie);
  if (response.body) await pipeline(Readable.fromWeb(response.body), res);
  else res.end();
}
app.use((req, res, next) => {
  void render(req, res).catch(next);
});
app.listen(5173, '0.0.0.0');
