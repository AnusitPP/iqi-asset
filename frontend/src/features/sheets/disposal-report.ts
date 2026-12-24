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
    item.number || 'ไม่ระบุเลขครุภัณฑ์',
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
