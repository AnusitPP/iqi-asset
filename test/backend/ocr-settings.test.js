import assert from 'node:assert/strict';
import test from 'node:test';
import { createOcrSettings } from '../../backend/src/features/sheets/ocr-settings.js';

test('OCR settings send keys only to the resolved provider and activate only verified free vision models', async (t) => {
  const vision = {
    id: 'example/vision:free',
    name: 'Vision',
    architecture: { input_modalities: ['image'], output_modalities: ['text'] },
    pricing: { prompt: '0', completion: '0' },
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/key')) return Response.json({});
    if (url.includes('openrouter.ai')) {
      return Response.json({
        data: [
          vision,
          { ...vision, id: 'example/paid:free', pricing: { ...vision.pricing, image: '1' } },
        ],
      });
    }
    if (url.includes('googleapis.com')) {
      return Response.json({
        models: [
          { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
        ],
      });
    }
    return Response.json({ data: [{ id: 'gpt-example' }] });
  });
  let stored;
  const settings = createOcrSettings(
    {
      readSpreadsheetSetting: async () => stored,
      assertReportWriteAllowed() {},
      writeSpreadsheetSetting: async (_, value) => {
        stored = value;
      },
    },
    'test secret',
  );

  assert.equal((await settings.inspect('unknown-key')).provider, null);
  await assert.rejects(settings.inspect('sk-or-example', 'OpenAI'), { status: 400 });
  assert.equal(requests.length, 0);

  const gemini = await settings.inspect('AQ.example-key');
  assert.equal(gemini.provider, 'Gemini');
  assert.equal(gemini.canActivate, false);
  assert.equal(requests.at(-1).options.headers['x-goog-api-key'], 'AQ.example-key');
  await assert.rejects(settings.save('AQ.example-key', gemini.models[0].id, 'Gemini'), {
    status: 400,
  });

  const openai = await settings.inspect('sk-proj-example');
  assert.equal(openai.provider, 'OpenAI');
  assert.equal(openai.canActivate, false);
  assert.equal((await settings.inspect('unknown-key', 'OpenAI')).models[0].id, 'gpt-example');
  assert.equal(requests.at(-1).url, 'https://api.openai.com/v1/models');

  const router = await settings.inspect('sk-or-example');
  assert.equal(router.provider, 'OpenRouter');
  assert.deepEqual(router.models, [{ id: vision.id, name: vision.name }]);
  assert.equal(router.canActivate, true);
  assert.equal(stored, undefined);
  await settings.save('sk-or-example', vision.id, 'OpenRouter');
  assert.ok(!stored.includes('sk-or-example'));
  assert.equal((await settings.read()).model.id, vision.id);
  const eligibleGemini = await settings.inspect('AQ.example-key', 'Gemini', true);
  assert.equal(eligibleGemini.confirmableModelId, 'models/gemini-3.1-flash-lite');
  await assert.rejects(
    settings.save('AQ.example-key', 'models/some-other-model', 'Gemini', 'admin-test'),
    { status: 400 },
  );
  assert.deepEqual(
    await settings.save(
      'AQ.example-key',
      eligibleGemini.confirmableModelId,
      'Gemini',
      'admin-test',
    ),
    { model: eligibleGemini.models[0], provider: 'Gemini', keySuffix: '-key' },
  );
  assert.equal((await settings.read()).provider, 'Gemini');
  assert.equal((await settings.read()).confirmedBy, 'admin-test');
  assert.ok(!stored.includes('AQ.example-key'));
});
