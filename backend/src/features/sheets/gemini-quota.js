import { throwHttpError as fail } from '../../core/errors/errors.js';

const limit = 300;
const metadataKey = 'iqi-gemini-ocr-usage';
const pacificDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' });

async function readDay(adapter, date) {
  const day = pacificDay.format(date);
  const metadata = await adapter.searchSpreadsheetSettings(metadataKey);
  return { day, metadata, used: metadata.filter((entry) => entry.metadataValue === day).length };
}

export async function geminiQuota(adapter, date = new Date()) {
  const { used } = await readDay(adapter, date);
  return { used, limit };
}

export async function reserveGeminiRequest(adapter, date = new Date()) {
  adapter.assertReportWriteAllowed();
  const dayStart = Date.parse(pacificDay.format(date)) / 86400000;
  const base = 800000000 + dayStart * limit;
  for (let attempt = 0; attempt < 4; attempt++) {
    const { day, metadata, used } = await readDay(adapter, date);
    const occupied = new Set(metadata.map(({ metadataId }) => metadataId));
    let slot = 0;
    while (slot < limit && occupied.has(base + slot)) slot++;
    if (used >= limit || slot === limit)
      throw Object.assign(new Error('โควต้า Gemini วันนี้หมดแล้ว (300 คำขอ)'), {
        status: 429,
        code: 'OCR_DAILY_QUOTA_EXHAUSTED',
      });
    const expired = [
      ...new Set(
        metadata
          .map(({ metadataValue }) => metadataValue)
          .filter((value) => Date.parse(value) / 86400000 < dayStart - 1),
      ),
    ];
    // A spreadsheet-unique metadata ID lets only one concurrent caller claim a slot.
    const claimed = await adapter.createSpreadsheetSettingSlot(
      metadataKey,
      day,
      base + slot,
      expired,
    );
    if (claimed) return;
  }
  fail(503, 'มีการอ่านรูปพร้อมกันหลายรายการ กรุณาลองอีกครั้ง');
}
