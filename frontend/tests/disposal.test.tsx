import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExcelJS from 'exceljs';
import { Disposal } from '../src/features/sheets/disposal';
import { assetKey, type Entry } from '../src/features/sheets/disposal-report';
let rows: Entry[] = [];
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
      damage: '',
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
  await screen.findByText(/002/);
  await user.click(screen.getByText('เพิ่มรายการเสนอจำหน่าย'));
  await user.type(await screen.findByLabelText(/^เลขครุภัณฑ์/), '๐๐๑');
  await user.click(await screen.findByText('ใช้ข้อมูลทะเบียน'));
  await user.type(screen.getByLabelText(/^รายละเอียดการชำรุด/), 'จอแตก');
  await user.click(screen.getByText('บันทึกและเพิ่มถัดไป'));
  await waitFor(() => expect(rows).toHaveLength(2));
  await user.type(screen.getByLabelText(/^เลขครุภัณฑ์/), '001');
  await screen.findByText(/มีเลขครุภัณฑ์นี้/);
  await user.clear(screen.getByLabelText(/^เลขครุภัณฑ์/));
  await user.type(screen.getByLabelText(/^เลขครุภัณฑ์/), 'NEW-003');
  await screen.findByText(/พบเลขใหม่นอกทะเบียน/);
  await user.type(screen.getByLabelText(/^ชื่อครุภัณฑ์/), 'เครื่องพบนอกทะเบียน');
  await user.type(screen.getByLabelText(/^สถานที่จัดเก็บ/), 'ห้อง 2');
  await user.type(screen.getByLabelText(/^รายละเอียดการชำรุด/), 'เปิดไม่ติด');
  await user.click(screen.getByText('ยืนยันบันทึก'));
  await screen.findByRole('checkbox', { name: /NEW-003/ });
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
});
vi.mock('../src/features/photos/photo-utils', () => ({
  validatePhotoUploadSelection: vi.fn(),
  preparePhotoForUpload: async (file: File) => file,
}));
vi.mock('zxing-wasm/reader', () => ({
  readBarcodes: async () => [
    {
      text: 'QR-01',
      position: {
        topLeft: { x: 0, y: 0 },
        topRight: { x: 10, y: 0 },
        bottomLeft: { x: 0, y: 10 },
        bottomRight: { x: 10, y: 10 },
      },
    },
  ],
}));
vi.mock('tesseract.js', () => ({
  PSM: { SPARSE_TEXT: 11 },
  createWorker: async () => ({
    setParameters: vi.fn(),
    terminate: vi.fn(),
    recognize: async (image: Blob | HTMLCanvasElement) => ({
      data: {
        text: image instanceof Blob ? '' : 'ก-01',
        confidence: image instanceof Blob ? 0 : 91,
        blocks:
          image instanceof Blob
            ? []
            : [
                {
                  paragraphs: [
                    {
                      lines: [
                        { words: [{ text: 'ก-01', bbox: { x0: 20, x1: 60, y0: 10, y1: 30 } }] },
                      ],
                    },
                  ],
                },
              ],
      },
    }),
  }),
}));
it('retries tilted text and assigns OCR and QR boxes to editable fields', async () => {
  rows = [];
  const rotate = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    save: vi.fn(),
    translate: vi.fn(),
    rotate,
    drawImage: vi.fn(),
    restore: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close: vi.fn() }));
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient()}>
        <Disposal />
      </QueryClientProvider>
    </MantineProvider>,
  );
  const add = screen.getByText('เพิ่มรายการเสนอจำหน่าย').closest('button')!;
  await waitFor(() => expect(add.disabled).toBe(false));
  await user.click(add);
  await user.upload(
    document.querySelector<HTMLInputElement>('input[type=file]')!,
    new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
  );
  const hit = await screen.findByLabelText('ก-01');
  expect(rotate).toHaveBeenCalledWith((-7 * Math.PI) / 180);
  await user.click(hit);
  expect(screen.getByDisplayValue('ก-01')).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('แตะข้อความเพื่อใส่ในช่อง'), 'serial');
  await user.click(screen.getByLabelText('QR-01'));
  expect(screen.getByDisplayValue('QR-01')).toBeTruthy();
});
