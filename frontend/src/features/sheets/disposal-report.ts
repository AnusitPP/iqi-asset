export const labels = {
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
const title = 'รายการครุภัณฑ์เสนอจำหน่าย';
export async function exportDisposal(items: Entry[], format: 'xlsx' | 'pdf') {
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
  if (format === 'xlsx') {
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
    sheet.mergeCells(1, 1, 1, fields.length);
    sheet.addRow([...Object.values(labels), 'ภาพหลักฐาน']);
    sheet.getRow(1).font = { bold: true, size: 16 };
    sheet.getRow(2).font = { bold: true };
    sheet.columns.forEach((col) => {
      col.width = 22;
      col.alignment = { wrapText: true, vertical: 'middle' };
    });
    sheet.getColumn(fields.length + 1).width = 32;
    for (const item of items) {
      const row = sheet.addRow(fields.map((k) => item[k]));
      row.height = 105;
      for (const [i, base64] of item.photos.entries()) {
        const r = i ? sheet.addRow([item.number]) : row;
        r.height = 105;
        sheet.addImage(book.addImage({ base64, extension: 'jpeg' }), {
          tl: { col: fields.length, row: r.number - 1 },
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
    return;
  }
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d')!;
  let pages = 0;
  function finish() {
    if (pages++) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.88), 'JPEG', 0, 0, 210, 297);
  }
  for (const [i, item] of items.entries()) {
    let y = 0;
    function start() {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 1240, 1754);
      ctx.fillStyle = '#174569';
      ctx.font = 'bold 36px sans-serif';
      ctx.fillText(summary, 66, 90);
      ctx.font = '28px sans-serif';
      ctx.fillText(i + 1 + '. ' + item.number, 66, 150, 1100);
      y = 215;
    }
    start();
    for (const key of fields) {
      ctx.fillStyle = '#174569';
      ctx.fillText(labels[key], 66, y, 305);
      ctx.fillStyle = '#142537';
      let line = '';
      for (const c of (item[key] || '-') + '\n') {
        if (c === '\n' || ctx.measureText(line + c).width > 775) {
          ctx.fillText(line, 390, y);
          line = '';
          y += 45;
          if (y > 1650) {
            finish();
            start();
          }
        }
        if (c !== '\n') line += c;
      }
    }
    for (const [n, src] of item.photos.entries()) {
      if (n % 2 === 0 && y + 410 > 1690) {
        finish();
        start();
      }
      const img = new Image();
      img.src = src;
      await img.decode();
      const scale = Math.min(535 / img.width, 390 / img.height);
      ctx.drawImage(img, 66 + (n % 2) * 560, y, img.width * scale, img.height * scale);
      if (n % 2) y += 415;
    }
    finish();
  }
  pdf.save(title + '.pdf');
}
