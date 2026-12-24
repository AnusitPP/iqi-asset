import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import sharp from 'sharp';
import { registerDisposalRoutes } from '../../backend/src/features/sheets/disposal.js';

test('disposal OCR retries only for a temporary provider failure and stays free', async (t) => {
  const previousKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  });
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.user = { permissions: ['SHEETS_VIEW', 'SHEETS_ADD'] };
    next();
  });
  registerDisposalRoutes(app, {}, {});
  app.use((error, _req, res, _next) =>
    res.status(error.status ?? 500).json({ error: error.message }),
  );
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } })
    .jpeg()
    .toBuffer();
  const photo = 'data:image/jpeg;base64,' + image.toString('base64');
  const fetchLocal = fetch;
  const models = [];
  let quotaReached = false;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    models.push(body.model);
    assert.deepEqual(body.provider.max_price, { prompt: 0, completion: 0, image: 0 });
    assert.equal(body.messages[1].content.filter((part) => part.type === 'image_url').length, 2);
    if (quotaReached) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    if (models.length === 1)
      return Response.json({ error: { metadata: { provider_name: 'Provider' } } }, { status: 429 });
    return Response.json({ choices: [{ message: { content: '{"serial":"00013-SN"}' } }] });
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/sheets/disposal/read-label';
  const read = () =>
    fetchLocal(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photos: [photo, photo] }),
    });
  const success = await read();
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { suggestions: [{ field: 'serial', text: '00013-SN' }] });
  assert.deepEqual(models, ['particle-ai/particle-1:free', 'particle-ai/particle-1:free']);
  quotaReached = true;
  const limited = await read();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal(models.length, 3);
});
