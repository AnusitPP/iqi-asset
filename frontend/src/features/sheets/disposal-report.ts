export const labels = {
  number: 'เลขครุภัณฑ์',
  code: 'รหัสเพิ่มเติม',
  name: 'ชื่อครุภัณฑ์',
  serial: 'Serial Number',
  brand: 'ยี่ห้อ',
  model: 'รุ่น',
  location: 'สถานที่จัดเก็บ',
  condition: 'สภาพ',
  date: 'วันที่ตรวจ',
  inspector: 'ผู้ตรวจสอบ',
};
export const fields = Object.keys(labels) as (keyof typeof labels)[];
export type Entry = Record<keyof typeof labels, string> & {
  photos: string[];
  id?: string;
  revision?: string;
};
export function assetKey(value: string) {
  return value
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
    .replace(/\s/g, '')
    .toUpperCase();
}
const title = 'รายงานครุภัณฑ์ ปี 70';
export const reportHeaders = [
  'เลขครุภัณฑ์',
  'ชื่ออุปกรณ์',
  'ราคาทุน',
  'สภาพ',
  'ที่ตั้ง',
  'S/N',
  'วันที่อัปเดตล่าสุด',
  'รูป (ลิงก์)',
  'ชื่อผู้ถือครอง',
];
export function reportRow(item: Entry, cost = '') {
  return [
    item.number,
    item.name,
    cost,
    item.condition,
    item.location,
    item.serial,
    item.date,
    item.photos.join('\n'),
    '',
  ];
}
export async function exportDisposal(items: Entry[], costs: ReadonlyMap<string, string>) {
  items = await Promise.all(
    items.map(async (item) => ({
      ...item,
      photos: await Promise.all(
        item.photos.map(async (url) => {
          if (url.startsWith('data:')) return url;
          const response = await fetch(url, { cache: 'no-store' });
          if (!response.ok) throw new Error('โหลดรูปหลักฐานไม่ได้');
          const blob = await response.blob();
          return new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        }),
      ),
    })),
  );
  const summary = title + ' รวม ' + items.length + ' รายการ';
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('เสนอจำหน่าย', {
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  sheet.addRow([summary]);
  sheet.mergeCells(1, 1, 1, 5);
  sheet.addRow([
    'เลขครุภัณฑ์',
    'รายการ',
    'ราคาทุน',
    'สภาพ',
    'ที่ตั้งปัจจุบัน',
    'S/N',
    'ภาพหลักฐาน',
  ]);
  sheet.getRow(1).font = { bold: true, size: 16 };
  sheet.getRow(2).font = { bold: true };
  sheet.columns.forEach((col) => {
    col.width = 22;
    col.alignment = { wrapText: true, vertical: 'middle' };
  });
  sheet.getColumn(7).width = 32;
  for (const item of items) {
    const row = sheet.addRow(reportRow(item, costs.get(assetKey(item.number))).slice(0, 6));
    row.height = 105;
    for (const [i, base64] of item.photos.entries()) {
      const r = i ? sheet.addRow([item.number]) : row;
      r.height = 105;
      sheet.addImage(book.addImage({ base64, extension: 'jpeg' }), {
        tl: { col: 6, row: r.number - 1 },
        ext: { width: 190, height: 135 },
      });
    }
  }
  const url = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]));
  const link = document.createElement('a');
  link.href = url;
  link.download = title + '.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
