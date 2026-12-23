import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExcelJS from 'exceljs';
import { Disposal } from '../src/features/sheets/disposal';
import { assetKey, type Entry } from '../src/features/sheets/disposal-report';
let rows: Entry[] = [];
const pdf = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('html-to-image', () => ({
  getFontEmbedCSS: async () => '',
  toCanvas: async () => document.createElement('canvas'),
}));
vi.mock('jspdf', () => ({
  jsPDF: class {
    addPage() {}
    addImage() {}
    save = pdf.save;
  },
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
        if (options?.body) {
          rows = [{ ...options.body.entry, id: 'new', revision: '1' }, ...rows];
          return { ok: true };
        }
        if (path === '/api/sheets/disposal') return { entries: rows };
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
it('checks registry, saves, catches duplicates and exports only checked items', async () => {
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
  await screen.findByRole('checkbox', { name: /002/ });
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
  await screen.findByRole('checkbox', { name: /NEW-003/ });
  expect(rows.find((row) => row.number === 'NEW-003')?.location).toBe('IQI');
  await user.click(await screen.findByRole('checkbox', { name: /จอภาพ/ }));
  const create = vi.fn(() => 'blob:test');
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: vi.fn() }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await user.click(screen.getByText('Excel'));
  await waitFor(() => expect(create).toHaveBeenCalled());
  const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob;
  const buffer = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0]!;
  expect(sheet.rowCount).toBe(3);
  expect(sheet.getCell('A3').value).toBe('๐๐๑');
  await user.click(screen.getByRole('button', { name: 'เลือกข้อมูลสำหรับ PDF' }));
  await user.click(screen.getByRole('button', { name: 'ดาวน์โหลด PDF' }));
  await waitFor(() => expect(pdf.save).toHaveBeenCalledWith('รายงานครุภัณฑ์ ปี 70.pdf'));
});
