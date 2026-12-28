import assert from 'node:assert/strict';
import test from 'node:test';
import {
  geminiQuota,
  reserveGeminiRequest,
} from '../../backend/src/features/sheets/gemini-quota.js';

test('Gemini quota is shared across concurrent instances and stops at 300 before resetting', async () => {
  const entries = new Map();
  const adapter = {
    assertReportWriteAllowed() {},
    async searchSpreadsheetSettings() {
      return [...entries.values()];
    },
    async createSpreadsheetSettingSlot(_key, metadataValue, metadataId) {
      if (entries.has(metadataId)) return false;
      entries.set(metadataId, { metadataId, metadataValue });
      return true;
    },
  };
  const day = new Date('2026-12-29T07:59:00Z');
  for (let index = 0; index < 299; index++) await reserveGeminiRequest(adapter, day);
  assert.deepEqual(await geminiQuota(adapter, day), { used: 299, limit: 300 });
  const attempts = await Promise.allSettled([
    reserveGeminiRequest(adapter, day),
    reserveGeminiRequest(adapter, day),
  ]);
  assert.equal(attempts.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(
    attempts.find(({ status }) => status === 'rejected').reason.code,
    'OCR_DAILY_QUOTA_EXHAUSTED',
  );
  assert.deepEqual(await geminiQuota(adapter, day), { used: 300, limit: 300 });
  const nextDay = new Date('2026-12-29T08:00:00Z');
  assert.deepEqual(await geminiQuota(adapter, nextDay), { used: 0, limit: 300 });
  await reserveGeminiRequest(adapter, nextDay);
  assert.deepEqual(await geminiQuota(adapter, nextDay), { used: 1, limit: 300 });
});
