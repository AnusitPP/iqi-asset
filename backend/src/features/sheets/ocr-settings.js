import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { throwHttpError as fail } from '../../core/errors/errors.js';

const setting = 'iqi-disposal-ocr';
const origin = 'https://openrouter.ai/api/v1';
export const geminiModelId = 'models/gemini-3.1-flash-lite';
const defaultModel = { id: 'particle-ai/particle-1:free', name: 'Particle 1 (ฟรี)' };

const providers = {
  OpenRouter: [origin + '/models/user', 'Authorization'],
  Gemini: [
    'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    'x-goog-api-key',
  ],
  OpenAI: ['https://api.openai.com/v1/models', 'Authorization'],
};

async function inspect(key, selectedProvider, canConfirmGemini = false) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9._-]{8,512}$/.test(key))
    fail(400, 'กรุณาตรวจรูปแบบ API key');
  const detected = key.startsWith('sk-or-')
    ? 'OpenRouter'
    : /^(AIza|AQ\.)/.test(key)
      ? 'Gemini'
      : /^sk-(proj|svcacct)-/.test(key)
        ? 'OpenAI'
        : null;
  if (
    selectedProvider != null &&
    (typeof selectedProvider !== 'string' || !Object.hasOwn(providers, selectedProvider))
  )
    fail(400, 'กรุณาเลือกผู้ให้บริการที่รองรับ');
  if (detected && selectedProvider && detected !== selectedProvider)
    fail(400, 'ผู้ให้บริการที่เลือกไม่ตรงกับรูปแบบคีย์');
  const provider = detected ?? selectedProvider;
  if (!provider) return { provider: null, models: [], canActivate: false };
  const [catalogUrl, header] = providers[provider];
  const headers = { [header]: provider === 'Gemini' ? key : 'Bearer ' + key };
  const request = (url) =>
    fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
  try {
    if (provider === 'OpenRouter') {
      const identity = await request(origin + '/key');
      if ([401, 403].includes(identity.status)) fail(400, 'OpenRouter ไม่ยอมรับคีย์นี้');
      if (!identity.ok) fail(502, 'ตรวจคีย์ OpenRouter ไม่สำเร็จ กรุณาลองอีกครั้ง');
    }
    const response = await request(catalogUrl);
    if ([400, 401, 403].includes(response.status))
      fail(400, `${provider} ไม่ยอมรับคีย์หรือไม่มีสิทธิ์ดูโมเดล`);
    if (!response.ok) fail(502, `โหลดรายชื่อโมเดลจาก ${provider} ไม่สำเร็จ`);
    const { data, models } = await response.json();
    if (provider !== 'OpenRouter') {
      const available =
        provider === 'Gemini'
          ? (models ?? [])
              .filter((item) => item.supportedGenerationMethods?.includes('generateContent'))
              .map(({ name, displayName }) => ({ id: name, name: displayName || name }))
          : data.map(({ id }) => ({ id, name: id }));
      const confirmationModel =
        provider === 'Gemini' &&
        canConfirmGemini &&
        available.find(({ id }) => id === geminiModelId);
      return {
        provider,
        models: available,
        canActivate: false,
        confirmableModelId: confirmationModel ? confirmationModel.id : undefined,
      };
    }
    const free = data
      .filter(
        (model) =>
          typeof model.id === 'string' &&
          model.id.endsWith(':free') &&
          typeof model.name === 'string' &&
          model.name &&
          model.architecture?.input_modalities?.includes('image') &&
          model.architecture?.output_modalities?.includes('text') &&
          ['prompt', 'completion'].every((field) => ['0', 0].includes(model.pricing?.[field])) &&
          ['image', 'request'].every(
            (field) => model.pricing?.[field] == null || ['0', 0].includes(model.pricing[field]),
          ),
      )
      .map(({ id, name }) => ({ id, name }));
    return { provider, models: free, canActivate: free.length > 0 };
  } catch (error) {
    if (error.status) throw error;
    fail(502, `เชื่อมต่อ ${provider} ไม่สำเร็จ กรุณาลองอีกครั้ง`);
  }
}

export function describeOcrSettings(active) {
  return active
    ? {
        model: active.model,
        provider: active.provider ?? 'OpenRouter',
        keySuffix: active.key.slice(-4),
      }
    : { model: null, provider: null, keySuffix: null };
}

export function createOcrSettings(adapter, appSecret) {
  const defaultKey = process.env.OPENROUTER_API_KEY?.trim();
  const encryptionKey =
    appSecret && createHmac('sha256', appSecret).update('iqi:disposal-ocr:v1').digest();
  const aad = Buffer.from('iqi:disposal-ocr:v1');

  return {
    inspect,
    async read() {
      const stored = await adapter.readSpreadsheetSetting(setting);
      if (!stored) return defaultKey ? { key: defaultKey, model: defaultModel } : null;
      if (!encryptionKey) fail(503, 'ระบบยังไม่ได้ตั้งค่าการเข้ารหัสคีย์ AI');
      try {
        const [iv, tag, ciphertext] = stored
          .split('.')
          .map((part) => Buffer.from(part, 'base64url'));
        const decipher = createDecipheriv('aes-256-gcm', encryptionKey, iv, { authTagLength: 16 });
        decipher.setAAD(aad);
        decipher.setAuthTag(tag);
        return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
      } catch {
        fail(503, 'เปิดการตั้งค่า AI ไม่สำเร็จ กรุณาบันทึกคีย์ใหม่');
      }
    },
    async save(key, modelId, provider, confirmedBy) {
      if (!encryptionKey) fail(503, 'ระบบยังไม่ได้ตั้งค่าการเข้ารหัสคีย์ AI');
      adapter.assertReportWriteAllowed();
      const inspection = await inspect(key, provider, Boolean(confirmedBy));
      const eligible =
        inspection.canActivate ||
        (inspection.confirmableModelId && inspection.confirmableModelId === modelId);
      const model = eligible && inspection.models.find(({ id }) => id === modelId);
      if (!model) fail(400, 'กรุณาเลือกโมเดลฟรีที่รองรับรูปภาพ');
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
      cipher.setAAD(aad);
      const ciphertext = Buffer.concat([
        cipher.update(
          JSON.stringify({
            key,
            model,
            provider: inspection.provider,
            ...(inspection.provider === 'Gemini' && {
              confirmedBy,
              confirmedAt: new Date().toISOString(),
            }),
          }),
        ),
        cipher.final(),
      ]);
      await adapter.writeSpreadsheetSetting(
        setting,
        [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.'),
      );
      return describeOcrSettings({ key, model, provider: inspection.provider });
    },
  };
}
