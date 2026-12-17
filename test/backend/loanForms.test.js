import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Loans, LOAN_HEADERS, RETURN_HEADERS } from '../helpers/lending.js';
import { registerLoansRoutes } from '../../backend/src/features/loans/routes.js';
import { GoogleSheets } from '../../backend/src/integrations/google/googleSheets.js';
beforeEach((t) =>
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-29T01:00:00Z') }),
);
const make = (config) => {
  const grids = { loans: [LOAN_HEADERS], returns: [RETURN_HEADERS] };
  const options = [];
  const adapter = {
    readLoanSheets: async () => structuredClone(grids),
    readReadyToBorrow: async () => [['เลขครุภัณฑ์', 'S/N', 'ชื่ออุปกรณ์']],
    readPickupTimes: async () => ['09:30', '12:15'],
    appendLoanRows: async (k, r, settings) => {
      options.push(settings);
      grids[k].push(...r);
    },
  };
  return { service: new Loans(adapter, config), grids, options };
};
const form = {
  requestId: 'form-test-001',
  borrower: 'ทดสอบ',
  team: 'IQI',
  category: 'คีย์บอร์ด (Keyboard)',
  identifier: '-',
  purpose: 'ประชุม',
  pickupTime: '09:30',
  start: '2026-10-29',
  due: '2026-10-30',
  notes: '',
};
test('original loan form accepts manual identifier and preserves selected type', async () => {
  const { service, grids } = make();
  await service.borrowForm(form);
  assert.equal(grids.loans[1][7], '-');
  assert.equal(grids.loans[1][6], form.category);
  assert.equal(grids.loans[1][14], 'รอดำเนินการ');
  await service.borrowForm(form);
  assert.equal(grids.loans.length, 2);
  await assert.rejects(() => service.borrowForm({ ...form, team: 'fake' }), { status: 400 });
  await assert.rejects(() => service.borrowForm({ ...form, due: '2026-10-28' }), { status: 400 });
  await assert.rejects(
    () => service.borrowForm({ ...form, requestId: 'long-loan', due: '2026-11-20' }),
    { status: 400 },
  );
});
test('saves the selected pickup time and rejects a closed slot', async () => {
  const { service, grids, options } = make();
  await assert.rejects(service.borrowForm({ ...form, pickupTime: '' }), { status: 400 });
  await assert.rejects(service.borrowForm({ ...form, pickupTime: '10:30' }), { status: 409 });
  assert.equal(grids.loans.length, 1);
  await service.borrowForm({ ...form, pickupTime: '09:30' });
  assert.deepEqual(options[0].pickup, { date: form.start, time: '09:30' });
  assert.equal((await service.borrowForm({ ...form, pickupTime: '09:30' })).unchanged, true);
  const separatePickup = { ...form, requestId: 'pickup-separate', start: '2026-10-30' };
  await assert.rejects(service.borrowForm({ ...separatePickup, pickupDate: '2026-10-28' }), {
    status: 400,
  });
  await assert.rejects(service.borrowForm({ ...separatePickup, pickupDate: '2026-10-31' }), {
    status: 400,
  });
  await service.borrowForm({ ...separatePickup, pickupDate: '2026-10-29', pickupTime: '12:15' });
  assert.deepEqual(options[1].pickup, { date: '2026-10-29', time: '12:15' });
});
test('only an account manager can configure pickup and custom slots keep their state', async () => {
  const adapter = new GoogleSheets({ spreadsheetId: 'fixture', keyFile: 'unused' });
  let developerMetadata = [];
  adapter.api.spreadsheets.get = async () => ({ data: { developerMetadata } });
  adapter.api.spreadsheets.batchUpdate = async ({ requestBody }) => {
    const saved = requestBody.requests[1].createDeveloperMetadata.developerMetadata;
    developerMetadata = [
      ...developerMetadata.filter((item) => item.metadataKey !== saved.metadataKey),
      saved,
    ];
  };
  assert.equal((await adapter.readPickupTimes()).length, 7);
  const routes = new Map();
  registerLoansRoutes(
    { get() {}, post() {}, patch() {}, put: (path, fn) => routes.set(path, fn) },
    {
      lendingLedger: { adapter },
    },
  );
  const save = async (permissions, slots, path = '/api/loan-pickup-times') => {
    let status = 200;
    const res = {
      status(code) {
        status = code;
        return this;
      },
      json() {},
    };
    await routes.get(path)({ user: { permissions }, body: { slots } }, res, (error) => {
      throw error;
    });
    return status;
  };
  assert.equal(await save(['LOAN_CREATE'], []), 403);
  assert.equal(await save(['LOAN_APPROVE'], []), 403);
  assert.equal(await save(['USER_MANAGE'], [{ time: '25:00', enabled: true }]), 400);
  assert.equal(await save(['USER_MANAGE'], [{ time: '12:15', enabled: true }]), 200);
  assert.deepEqual(await adapter.readPickupTimes(), ['12:15']);
  assert.equal((await adapter.readPickupTimes('return')).length, 7);
  assert.equal(await save(['RETURN_CREATE'], [], '/api/return-times'), 403);
  assert.equal(
    await save(['USER_MANAGE'], [{ time: '14:45', enabled: true }], '/api/return-times'),
    200,
  );
  assert.deepEqual(await adapter.readPickupTimes('return'), ['14:45']);
  assert.deepEqual(await adapter.readPickupTimes(), ['12:15']);
  assert.equal(await save(['USER_MANAGE'], [{ time: '12:15', enabled: false }]), 200);
  assert.deepEqual(await adapter.readPickupTimes(), []);
  assert.deepEqual(
    (await adapter.readPickupSlots()).find((slot) => slot.time === '12:15'),
    {
      time: '12:15',
      enabled: false,
    },
  );
});
test('writes pickup headers and values in the same Sheets batch as the loan', async () => {
  const adapter = new GoogleSheets({ spreadsheetId: 'fixture', keyFile: 'unused' });
  adapter.readLoanSheets = async () => ({ loans: [LOAN_HEADERS] });
  adapter.api.spreadsheets.get = async () => ({
    data: {
      sheets: [
        {
          properties: {
            title: 'รายการยืมครุภัณฑ์',
            sheetId: 2,
            gridProperties: { columnCount: 26 },
          },
        },
      ],
    },
  });
  let requests;
  adapter.api.spreadsheets.batchUpdate = async ({ requestBody }) => {
    requests = requestBody.requests;
  };
  await adapter.appendLoanRows('loans', [['loan-id']], {
    pickup: { date: form.start, time: '09:30' },
  });
  const text = (cells) => cells.slice(-2).map((cell) => cell.userEnteredValue.stringValue);
  assert.deepEqual(text(requests[0].updateCells.rows[0].values), ['วันที่นัดรับ', 'เวลานัดรับ']);
  assert.deepEqual(text(requests[1].appendCells.rows[0].values), [form.start, '09:30']);
});
test('writes return appointment after an existing comment column in the same batch', async () => {
  const adapter = new GoogleSheets({ spreadsheetId: 'fixture', keyFile: 'unused' });
  adapter.readLoanSheets = async () => ({
    loans: [LOAN_HEADERS],
    returns: [[...RETURN_HEADERS, 'comment']],
  });
  adapter.api.spreadsheets.get = async () => ({
    data: {
      sheets: [
        {
          properties: {
            title: 'รายการคืนครุภัณฑ์',
            sheetId: 3,
            gridProperties: { columnCount: 20 },
          },
        },
      ],
    },
  });
  let requests;
  adapter.api.spreadsheets.batchUpdate = async ({ requestBody }) => {
    requests = requestBody.requests;
  };
  await adapter.appendLoanRows('returns', [['return-id']], { returnTime: '13:30' });
  assert.deepEqual(requests[0].appendDimension, { sheetId: 3, dimension: 'COLUMNS', length: 1 });
  assert.equal(requests[1].updateCells.start.columnIndex, 20);
  assert.equal(
    requests[1].updateCells.rows[0].values[0].userEnteredValue.stringValue,
    'เวลานัดคืน',
  );
  const values = requests[2].appendCells.rows[0].values;
  assert.equal(values[19].userEnteredValue.stringValue, '');
  assert.equal(values[20].userEnteredValue.stringValue, '13:30');
});
test('original return form accepts external asset without staff/condition and awaits inspection', async () => {
  const { service, grids } = make();
  const b = {
    requestId: 'return-form-001',
    borrower: 'ผู้คืน',
    team: 'IQI',
    category: 'อื่นๆ',
    identifier: '111111111',
    date: '2026-10-29',
    returnTime: '09:30',
    notes: 'ชำรุด',
  };
  await assert.rejects(() => service.returnForm({ ...b, returnTime: undefined }), { status: 400 });
  await assert.rejects(() => service.returnForm({ ...b, returnTime: '15:00' }), { status: 409 });
  await service.returnForm(b);
  assert.equal(grids.returns[1][8], b.identifier);
  assert.equal(grids.returns[1][14], 'รอดำเนินการ');
  assert.equal(grids.returns[1][13], '');
  await service.returnForm(b);
  assert.equal(grids.returns.length, 2);
});

import { catalogCategory } from '../../shared/features/catalog/search.js';
test('catalog selections use authoritative sheet identity and reject missing records', async () => {
  const grids = { loans: [LOAN_HEADERS], returns: [RETURN_HEADERS] };
  const service = new Loans({
    readLoanSheets: async () => structuredClone(grids),
    readPickupTimes: async () => ['09:30'],
    readReadyToBorrow: async () => [
      ['เลขครุภัณฑ์', 'S/N', 'ชื่ออุปกรณ์'],
      ['A1', 'SN1', 'จอมอนิเตอร์ Samsung'],
    ],
    appendLoanRows: async (k, r) => grids[k].push(...r),
  });
  const selected = {
    ...form,
    identifier: 'tampered',
    category: catalogCategory('จอมอนิเตอร์'),
    selectedAsset: { asset: 'A1', serial: 'SN1' },
  };
  await service.borrowForm(selected);
  assert.equal(grids.loans[1][7], 'A1');
  assert.equal(grids.loans[1][8], 'SN1');
  assert.equal(grids.loans[1][9], 'จอมอนิเตอร์ Samsung');
  await assert.rejects(() => service.borrowForm({ ...selected, requestId: 'another-request' }), {
    status: 409,
  });
  await assert.rejects(
    () =>
      service.returnForm({
        ...selected,
        requestId: 'bad-return-001',
        date: '2026-10-29',
        selectedAsset: { asset: 'missing', serial: '' },
      }),
    { status: 409 },
  );
  await service.returnForm({
    ...selected,
    requestId: 'valid-return-001',
    date: '2026-10-29',
    returnTime: '09:30',
  });
  assert.equal(grids.returns[1][8], 'A1');
  assert.equal(grids.returns[1][9], 'SN1');
  assert.equal(grids.returns[1][14], 'รอดำเนินการ');
});

test('hosted submissions share the instance queue and reject conflicting requests', async () => {
  const { service, grids } = make({ hosted: true });
  const request = { ...form, identifier: 'A1' };
  const outcomes = await Promise.allSettled([
    service.borrowForm(request),
    service.borrowForm({ ...request, requestId: 'concurrent-form-02' }),
  ]);
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find((result) => result.status === 'rejected').reason.status, 409);
  assert.equal(grids.loans.length, 2);
  await assert.rejects(() => service.borrowForm({ ...request, purpose: 'changed' }), {
    status: 409,
  });
});

test('hosted loan and return submissions save and reuse the same request ID', async () => {
  const { service, grids } = make({ hosted: true });
  const loan = await service.borrowForm(form);
  assert.match(loan.id, /^STeP-IQI-L\d{8}-\d{6}-[A-Z0-9]{5}$/);
  assert.deepEqual(await service.borrowForm(form), { id: loan.id, unchanged: true });
  const returning = {
    requestId: 'hosted-return-001',
    borrower: form.borrower,
    team: form.team,
    category: 'อื่นๆ',
    identifier: 'external-asset',
    date: '2026-10-29',
    returnTime: '09:30',
    notes: '',
  };
  const returned = await service.returnForm(returning);
  assert.match(returned.id, /^STeP-IQI-R\d{8}-\d{6}-[A-Z0-9]{5}$/);
  assert.deepEqual(await service.returnForm(returning), { id: returned.id, unchanged: true });
  assert.equal(grids.loans.length, 2);
  assert.equal(grids.returns.length, 2);
});
