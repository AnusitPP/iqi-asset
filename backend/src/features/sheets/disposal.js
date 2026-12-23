import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { requirePermission } from '../auth/middleware/require-permission.js';
import { throwHttpError as fail } from '../../core/errors/errors.js';

const columns = {
  number: 'เลขครุภัณฑ์',
  code: 'รหัสเพิ่มเติม',
  name: 'ชื่อครุภัณฑ์',
  serial: 'Serial Number',
  brand: 'ยี่ห้อ',
  model: 'รุ่น',
  location: 'สถานที่จัดเก็บ',
  condition: 'สภาพ',
  damage: 'รายละเอียดการชำรุด',
  reason: 'เหตุผลที่เสนอจำหน่าย',
  date: 'วันที่ตรวจ',
  inspector: 'ผู้ตรวจสอบ',
};
const fields = Object.keys(columns);
const headers = [...Object.values(columns), 'รูปหลักฐาน (Drive)', 'รหัสรายการ', 'รุ่นข้อมูล'];
const path = '/api/sheets/disposal';
const assetKey = (value) =>
  value
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
    .replace(/\s/g, '')
    .toUpperCase();
const driveLink = (id) => `https://drive.google.com/file/d/${id}/view`;
const photoPath = (id) => `${path}/photo/${id}`;

async function read(adapter) {
  const sheet = await adapter.readDisposal();
  if (!sheet?.length) return { create: !sheet, initialize: true, entries: [] };
  if (sheet.length && headers.some((header, i) => sheet[0][i] !== header))
    fail(422, 'หัวตารางรายการเสนอจำหน่ายไม่ถูกต้อง');
  return {
    create: false,
    initialize: false,
    entries: sheet.slice(1).flatMap((row, i) => {
      const [links, id, revision] = row.slice(fields.length);
      if (!id || !revision) return [];
      const photos = String(links ?? '')
        .split('\n')
        .flatMap((link) => {
          const match = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/.exec(link);
          return match ? [photoPath(match[1])] : [];
        });
      return [
        {
          row: i + 2,
          legacyNotes: {
            reason: String(row[fields.indexOf('reason')] ?? ''),
            damage: String(row[fields.indexOf('damage')] ?? ''),
          },
          entry: {
            ...Object.fromEntries(fields.map((field, index) => [field, String(row[index] ?? '')])),
            id,
            revision,
            photos,
          },
        },
      ];
    }),
  };
}

export function registerDisposalRoutes(app, adapter, photoStore) {
  let pending = Promise.resolve();
  const route = (fn) => async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      await fn(req, res);
    } catch (error) {
      next(error);
    }
  };
  app.get(
    path,
    requirePermission('SHEETS_VIEW'),
    route(async (_req, res) => {
      const { entries } = await read(adapter);
      res.json({ entries: entries.map(({ entry }) => entry) });
    }),
  );
  app.get(
    path + '/photo/:id',
    requirePermission('SHEETS_VIEW'),
    route(async (req, res) => {
      const { entries } = await read(adapter);
      if (!entries.some(({ entry }) => entry.photos.includes(req.path)))
        fail(404, 'ไม่พบรูปหลักฐาน');
      res.type('jpeg').send(Buffer.from(await photoStore.read(req.params.id)));
    }),
  );
  app.post(
    path,
    requirePermission('SHEETS_VIEW'),
    (req, res, next) =>
      requirePermission(req.body?.entry ? 'SHEETS_ADD' : 'SHEETS_TRASH')(req, res, next),
    route(async (req, res) => {
      const { previous, entry } = req.body ?? {};
      if (!entry && !previous) fail(400, 'กรุณาเลือกรายการ');
      const write = pending.then(async () => {
        adapter.assertReportWriteAllowed();
        const { create, initialize, entries } = await read(adapter);
        const current = entries.find((item) => item.entry.id === previous?.id);
        if (previous && (!current || current.entry.revision !== previous.revision))
          fail(409, 'รายการถูกแก้ไขแล้ว กรุณาเปิดรายการล่าสุด');
        if (!entry) {
          await adapter.writeDisposal(headers, current.row, null, false);
          return;
        }
        const values = fields.map((field) => {
          if (field === 'reason' || field === 'damage') return current?.legacyNotes[field] ?? '';
          const value = entry[field];
          const optional = ['code', 'serial', 'brand', 'model'].includes(field);
          if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > 150)
            fail(400, 'กรุณากรอกข้อมูลให้ครบและตรวจความยาวของข้อความ');
          return value.trim();
        });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) fail(400, 'วันที่ตรวจไม่ถูกต้อง');
        if (
          entries.some(
            (item) => item !== current && assetKey(item.entry.number) === assetKey(entry.number),
          )
        )
          fail(409, 'มีเลขครุภัณฑ์นี้ในรายการเสนอจำหน่ายแล้ว');
        if (!Array.isArray(entry.photos) || entry.photos.length > 6)
          fail(400, 'แนบรูปได้สูงสุด 6 รูป');
        const id = current?.entry.id ?? randomUUID();
        const photos = await Promise.all(
          entry.photos.map(async (photo) => {
            if (typeof photo !== 'string') fail(400, 'รูปหลักฐานไม่ถูกต้อง');
            if (current?.entry.photos.includes(photo)) return driveLink(photo.split('/').at(-1));
            if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo) || photo.length > 470000)
              fail(400, 'รูปหลักฐานไม่ถูกต้องหรือมีขนาดใหญ่เกินไป');
            return sharp(Buffer.from(photo.split(',')[1], 'base64'), { limitInputPixels: 4000000 })
              .jpeg()
              .toBuffer()
              .catch(() => fail(400, 'อ่านรูปหลักฐานไม่ได้'));
          }),
        );
        const links = await Promise.all(
          photos.map(async (photo, i) =>
            typeof photo === 'string'
              ? photo
              : (await photoStore.upload(photo, `หลักฐาน-${i + 1}.jpg`, 'เสนอจำหน่าย-' + id, false))
                  .url,
          ),
        );
        await adapter.writeDisposal(
          headers,
          current?.row,
          [...values, links.join('\n'), id, randomUUID()],
          create,
          initialize,
        );
      });
      pending = write.catch(() => {});
      await write;
      res.json({ ok: true });
    }),
  );
}
