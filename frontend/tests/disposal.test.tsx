import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '../src/lib/api-client';
import { Disposal } from '../src/features/sheets/disposal';
import { assetKey, type Entry } from '../src/features/sheets/disposal-report';
let rows: Entry[] = [];
let quotaLimited = false;
const scannedPhotoCounts: number[] = [];
const pdf = vi.hoisted(() => ({ save: vi.fn(), create: vi.fn() }));
vi.mock('html-to-image', () => ({
  getFontEmbedCSS: async () => '',
  toCanvas: async () => document.createElement('canvas'),
}));
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor(options: unknown) {
      pdf.create(options);
    }
    addPage() {}
    addImage() {}
    save = pdf.save;
  },
}));
vi.mock('../src/features/photos/photo-utils', () => ({
  validatePhotoUploadSelection: vi.fn(),
  preparePhotoForUpload: async (file: File) => file,
}));
vi.mock('idb-keyval', () => ({
  get: async () => [],
}));
vi.mock('../src/features/auth/auth-provider', () => ({
  useAuthSession: () => ({
    user: { id: 'abc', name: 'ผู้ตรวจ' },
    can: () => true,
    api: {
      request: async (
        path: string,
        _schema: unknown,
        options?: { body?: { entry?: Entry; photos?: string[] } },
      ) => {
        if (path.endsWith('/read-label')) {
          scannedPhotoCounts.push(options?.body?.photos?.length ?? 0);
          if (quotaLimited) throw new ApiError('', 429, '1');
          return {
            suggestions: [
              { field: 'number', text: 'IQI-CAM-6008023' },
              { field: 'serial', text: '00013-SN' },
            ],
          };
        }
        if (options?.body?.entry) {
          rows = [{ ...options.body.entry, id: 'new', revision: '1' }, ...rows];
          return { ok: true };
        }
        if (path === '/api/sheets/disposal') return { entries: rows, canReadLabel: true };
        return {
          rows: [
            ['เลขครุภัณฑ์', 'ชื่ออุปกรณ์', 'ที่ตั้ง'],
            ['001', 'จอภาพ', 'ห้อง 1'],
          ],
        };
      },
    },
  }),
}));
afterEach(() => {
  scannedPhotoCounts.length = 0;
  quotaLimited = false;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('matches Thai digits without dropping leading zeroes', () => {
  expect(assetKey(' ก - ๐๑๒๓๔๕๖๗๘๙/a')).toBe('ก-0123456789/A');
});
it('saves manual disposal rows and exports through the shared A4 PDF', async () => {
  rows = [
    {
      number: '002',
      name: 'กล้องวงจรปิด',
      condition: 'ชำรุด',
      photos: [],
      code: '',
      serial: '',
      brand: '',
      model: '',
      location: '',
      date: '',
      inspector: '',
    },
  ];
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient()}>
        <Disposal />
      </QueryClientProvider>
    </MantineProvider>,
  );
  await within(await screen.findByRole('table', { name: 'ตารางรายการครุภัณฑ์' })).findByText('002');
  expect(screen.getByRole('heading', { name: 'รายงานครุภัณฑ์ ปี 70' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'ที่ตั้งปัจจุบัน' })).toBeTruthy();
  const search = screen.getByLabelText('ค้นหารายการเสนอจำหน่าย', { selector: 'input' });
  await user.type(search, 'วงจร');
  await user.click(await screen.findByRole('option', { name: 'กล้องวงจรปิด' }));
  expect(search).toHaveProperty('value', 'กล้องวงจรปิด');
  await user.clear(search);
  await user.click(screen.getByText('เพิ่มรายการเสนอจำหน่าย'));
  expect(screen.getByDisplayValue('IQI')).toBeTruthy();
  expect(screen.queryByLabelText('รายละเอียดการชำรุด')).toBeNull();
  expect(screen.queryByLabelText('ตัวอ่านข้อความ')).toBeNull();
  const name = screen.getByLabelText(/^ชื่อครุภัณฑ์/, { selector: 'input' });
  await user.type(name, 'วงจร');
  await user.click(await screen.findByRole('option', { name: 'กล้องวงจรปิด' }));
  expect(name).toHaveProperty('value', 'กล้องวงจรปิด');
  await user.type(await screen.findByLabelText(/^เลขครุภัณฑ์/), '๐๐๑');
  await user.click(await screen.findByText('ใช้ข้อมูลทะเบียน'));
  await user.click(screen.getByText('บันทึกและเพิ่มถัดไป'));
  await waitFor(() => expect(rows).toHaveLength(2));
  await user.type(screen.getByLabelText(/^เลขครุภัณฑ์/), '001');
  await screen.findByText(/มีเลขครุภัณฑ์นี้/);
  await user.clear(screen.getByLabelText(/^เลขครุภัณฑ์/));
  await user.type(screen.getByLabelText(/^เลขครุภัณฑ์/), 'NEW-003');
  await screen.findByText(/พบเลขใหม่นอกทะเบียน/);
  await user.type(
    screen.getByLabelText(/^ชื่อครุภัณฑ์/, { selector: 'input' }),
    'เครื่องพบนอกทะเบียน',
  );
  expect(screen.getByDisplayValue('IQI')).toBeTruthy();
  await user.click(screen.getByText('ยืนยันบันทึก'));
  await within(screen.getByRole('table', { name: 'ตารางรายการครุภัณฑ์' })).findByText('NEW-003');
  expect(rows.find((row) => row.number === 'NEW-003')?.location).toBe('IQI');
  await user.click(screen.getByRole('button', { name: 'เพิ่มรายการเสนอจำหน่าย' }));
  for (const name of ['รายการไม่ติดป้าย 1', 'รายการไม่ติดป้าย 2']) {
    await user.type(screen.getByLabelText(/^ชื่อครุภัณฑ์/, { selector: 'input' }), name);
    expect(screen.getByRole('button', { name: 'บันทึกและเพิ่มถัดไป' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(screen.getByRole('checkbox', { name: 'ไม่ได้ระบุเลขครุภัณฑ์' }));
    expect(screen.getByLabelText(/^เลขครุภัณฑ์/)).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: 'บันทึกและเพิ่มถัดไป' }));
    await waitFor(() =>
      expect(rows.some((row) => row.name === name && row.number === '')).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/^ชื่อครุภัณฑ์/, { selector: 'input' })).toHaveProperty(
        'value',
        '',
      ),
    );
  }
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'เลือกข้อมูลสำหรับ PDF A4' }));
  await user.click(screen.getByRole('button', { name: 'ดาวน์โหลด PDF A4' }));
  await waitFor(() => expect(pdf.save).toHaveBeenCalledWith('รายงานครุภัณฑ์ ปี 70.pdf'));
  expect(pdf.create).toHaveBeenCalledWith(expect.objectContaining({ format: 'a4' }));
}, 12000);

it('scans two photos, retries after replacing a photo, and waits on the free quota', async () => {
  rows = [];
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient()}>
        <Disposal />
      </QueryClientProvider>
    </MantineProvider>,
  );
  await screen.findByRole('table', { name: 'ตารางรายการครุภัณฑ์' });
  await user.click(screen.getByRole('button', { name: 'เพิ่มรายการเสนอจำหน่าย' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'ถ่ายรูป' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: 'เลือกรูปจากเครื่อง' })).toBeTruthy();
  const camera = dialog.querySelector<HTMLInputElement>('input[capture="environment"]')!;
  const gallery = dialog.querySelector<HTMLInputElement>('input[multiple]')!;
  expect(camera.multiple).toBe(false);
  expect(gallery.hasAttribute('capture')).toBe(false);
  await user.upload(camera, new File(['captured photo'], 'camera.jpg', { type: 'image/jpeg' }));
  await screen.findByAltText('รูปหลักฐาน 1');
  await user.upload(
    gallery,
    [2, 3].map(
      (i) => new File(['gallery jpeg ' + i], 'label-' + i + '.jpg', { type: 'image/jpeg' }),
    ),
  );
  await user.click(await screen.findByRole('checkbox', { name: 'อ่านรูป 3' }));
  const readButton = await screen.findByRole('button', {
    name: 'อ่านข้อความด้วย OpenRouter (2 รูป)',
  });
  await user.click(readButton);
  await waitFor(() => expect(scannedPhotoCounts).toEqual([2]));
  const serialTarget = await screen.findByLabelText('ใส่ข้อความลงช่อง (Serial Number)');
  expect(screen.queryByDisplayValue('IQI-CAM-6008023')).toBeNull();
  await user.selectOptions(serialTarget, 'code');
  const apply = screen.getAllByRole('button', { name: 'ใส่ข้อความ' });
  await user.click(apply[0]!);
  await user.click(apply[1]!);
  expect(screen.getByLabelText(/^รหัสเพิ่มเติม/)).toHaveProperty('value', '00013-SN');
  const field = screen.getByLabelText(/^เลขครุภัณฑ์/);
  expect(field).toHaveProperty('value', 'IQI-CAM-6008023');
  await user.type(field, 'A');
  expect(field).toHaveProperty('value', 'IQI-CAM-6008023A');
  expect(rows).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'ลบรูป 1' }));
  await user.upload(
    camera,
    new File(['replacement camera photo'], 'new-label.jpg', { type: 'image/jpeg' }),
  );
  await screen.findByAltText('รูปหลักฐาน 3');
  expect(screen.queryByLabelText('ใส่ข้อความลงช่อง (Serial Number)')).toBeNull();
  expect(field).toHaveProperty('value', 'IQI-CAM-6008023A');
  const reread = screen.getByRole('button', { name: 'อ่านรูปที่เลือกอีกครั้ง (2 รูป)' });
  quotaLimited = true;
  await user.click(reread);
  await screen.findByText('OpenRouter ใช้งานไม่ได้ในขณะนี้');
  expect(reread).toHaveProperty('disabled', true);
  expect(screen.getByRole('checkbox', { name: 'อ่านรูป 2' })).toHaveProperty('disabled', false);
  expect(field).toHaveProperty('value', 'IQI-CAM-6008023A');
  quotaLimited = false;
  await waitFor(() => expect(reread).toHaveProperty('disabled', false), { timeout: 2000 });
  expect(scannedPhotoCounts).toEqual([2, 2]);
  await user.click(reread);
  await screen.findByLabelText('ใส่ข้อความลงช่อง (Serial Number)');
  expect(scannedPhotoCounts).toEqual([2, 2, 2]);
}, 12000);
