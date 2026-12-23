import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Disposal } from '../src/features/sheets/disposal';
import { assetKey, type Entry } from '../src/features/sheets/disposal-report';
let rows: Entry[] = [];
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
      request: async (path: string, _schema: unknown, options?: { body?: { entry: Entry } }) => {
        if (path.endsWith('/read-number')) return { number: 'IQI-CAM-6008023' };
        if (options?.body) {
          rows = [{ ...options.body.entry, id: 'new', revision: '1' }, ...rows];
          return { ok: true };
        }
        if (path === '/api/sheets/disposal') return { entries: rows, canReadNumber: true };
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
      name: 'other',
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
  await user.click(screen.getByText('เพิ่มรายการเสนอจำหน่าย'));
  expect(screen.getByDisplayValue('IQI')).toBeTruthy();
  expect(screen.queryByLabelText('รายละเอียดการชำรุด')).toBeNull();
  expect(screen.queryByLabelText('ตัวอ่านข้อความ')).toBeNull();
  await user.type(await screen.findByLabelText(/^เลขครุภัณฑ์/), '๐๐๑');
  await user.click(await screen.findByText('ใช้ข้อมูลทะเบียน'));
  await user.click(screen.getByText('บันทึกและเพิ่มถัดไป'));
  await waitFor(() => expect(rows).toHaveLength(2));
  await user.type(screen.getByLabelText(/^เลขครุภัณฑ์/), '001');
  await screen.findByText(/มีเลขครุภัณฑ์นี้/);
  await user.clear(screen.getByLabelText(/^เลขครุภัณฑ์/));
  await user.type(screen.getByLabelText(/^เลขครุภัณฑ์/), 'NEW-003');
  await screen.findByText(/พบเลขใหม่นอกทะเบียน/);
  await user.type(screen.getByLabelText(/^ชื่อครุภัณฑ์/), 'เครื่องพบนอกทะเบียน');
  expect(screen.getByDisplayValue('IQI')).toBeTruthy();
  await user.click(screen.getByText('ยืนยันบันทึก'));
  await within(screen.getByRole('table', { name: 'ตารางรายการครุภัณฑ์' })).findByText('NEW-003');
  expect(rows.find((row) => row.number === 'NEW-003')?.location).toBe('IQI');
  expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'เลือกข้อมูลสำหรับ PDF A4' }));
  await user.click(screen.getByRole('button', { name: 'ดาวน์โหลด PDF A4' }));
  await waitFor(() => expect(pdf.save).toHaveBeenCalledWith('รายงานครุภัณฑ์ ปี 70.pdf'));
  expect(pdf.create).toHaveBeenCalledWith(expect.objectContaining({ format: 'a4' }));
});

it('reads the chosen evidence photo and fills an editable asset number without saving', async () => {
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
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
  await user.upload(input, new File(['fake jpeg'], 'label.jpg', { type: 'image/jpeg' }));
  await user.click(await screen.findByRole('button', { name: 'อ่านเลขด้วย Gemini' }));
  const field = await screen.findByDisplayValue('IQI-CAM-6008023');
  await user.type(field, 'A');
  expect(screen.getByDisplayValue('IQI-CAM-6008023A')).toBeTruthy();
  expect(rows).toHaveLength(0);
});
