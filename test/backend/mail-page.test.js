import test from 'node:test';
import assert from 'node:assert/strict';
import { registerMailRoutes } from '../../backend/src/features/mail/routes.js';
import { protectApi } from '../../backend/src/features/auth/middleware/protect-api.js';
import { LENDING_STATUS } from '../../shared/features/lending/status.js';

test('mockup renders every selection including empty without reading Sheets or sending mail', async () => {
  const routes = {};
  const forbidden = () => {
    throw Error('Mockup must not read or send');
  };
  registerMailRoutes(
    {
      post: (path, handler) => {
        routes[path] = handler;
      },
    },
    {
      env: { FRONTEND_URL: 'https://portal.example.invalid' },
      lendingLedger: { readLedger: forbidden },
      readStaffNicknames: forbidden,
      factory: forbidden,
    },
  );
  const admin = { permissions: ['MAIL_VIEW', 'MAIL_SEND'] };
  const invoke = async (user, groups) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      set() {
        return this;
      },
      json(data) {
        this.data = data;
        return this;
      },
    };
    const req = { user, body: { groups }, method: 'POST', originalUrl: '/api/mail/mockup' };
    await protectApi(req, res, () => routes['/api/mail/mockup'](req, res));
    return res;
  };
  assert.equal((await invoke(null, [])).statusCode, 401);
  assert.equal((await invoke({ permissions: ['ASSET_EDIT'] }, [])).statusCode, 403);
  for (const groups of [undefined, 'pending', ['unknown'], ['pending', 'pending']])
    assert.equal((await invoke(admin, groups)).statusCode, 400);
  for (let mask = 0; mask < 8; mask++) {
    const groups = ['pending', 'return', 'overdue'].filter((_, index) => mask & (1 << index));
    const res = await invoke(admin, groups);
    assert.equal(res.statusCode, 200);
    assert.match(res.data.subject, /ข้อมูลจำลอง/);
    for (const [group, heading] of [
      ['pending', 'รายการรออนุมัติ'],
      ['return', 'รายการรอรับคืน'],
      ['overdue', 'รายการยืมเกินกำหนด'],
    ])
      assert.equal(res.data.html.includes(heading), groups.includes(group));
    assert.equal(res.data.html.includes('ไม่มีรายการที่ต้องดำเนินการ'), groups.length === 0);
    if (groups.includes('overdue')) assert.match(res.data.html, /เกินกำหนด 3 วัน/);
  }
});

test('mail preview protects ledger data and renders real HTML without SMTP', async () => {
  const routes = {};
  let reads = 0;
  registerMailRoutes(
    {
      post: (path, fn) => {
        routes[path] = fn;
      },
    },
    {
      env: {},
      lendingLedger: {
        readLedger: async () => {
          reads++;
          return { loans: [], returns: [], active: [] };
        },
      },
      factory: () => {
        throw Error('Preview must never use SMTP');
      },
    },
  );
  const admin = { permissions: ['MAIL_VIEW', 'MAIL_SEND'] };
  for (const [user, type, expected] of [
    [undefined, 'summary', 401],
    [{ permissions: [] }, 'summary', 403],
    [admin, 'invalid', 400],
    [admin, 'summary', 200],
    [admin, 'loan', 200],
    [admin, 'return', 200],
  ]) {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      set(key, value) {
        this[key] = value;
        return this;
      },
      json(data) {
        this.data = data;
        return this;
      },
    };
    await routes['/api/mail/preview']({ user, body: { type, email: 'a@example.com' } }, res);
    assert.equal(res.statusCode, expected);
    if (expected === 200) {
      assert.match(res.data.html, /<!DOCTYPE html>/);
      assert.match(res.data.subject, /IQI Asset/);
      assert.equal(res['Cache-Control'], 'no-store');
    } else assert.equal(reads, 0);
  }
  assert.equal(reads, 3);
});

test('manual mail separates configuration, Sheets and SMTP errors without exposing secrets', async () => {
  for (const stage of ['settings', 'sheets', 'smtp']) {
    let handler;
    registerMailRoutes(
      {
        post: (_path, fn) => {
          handler = fn;
        },
      },
      {
        env: {
          SMTP_HOST: 'smtp.example.com',
          SMTP_USER: 'user',
          SMTP_PASS: stage === 'settings' ? '' : 'secret',
          MAIL_FROM: 'sender@example.com',
        },
        lendingLedger: {
          readLedger: async () => {
            if (stage === 'sheets') throw Error('secret sheet details');
            return { loans: [], returns: [], active: [] };
          },
        },
        factory: () => ({
          send: async () => {
            throw Object.assign(Error('secret SMTP response'), { code: 'EAUTH' });
          },
        }),
      },
    );
    const response = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.data = data;
      },
    };
    await handler(
      {
        user: { permissions: ['MAIL_VIEW', 'MAIL_SEND'] },
        body: { email: 'recipient@example.com', type: 'summary' },
      },
      response,
    );
    assert.equal(response.statusCode, 502);
    assert.equal(response.data.stage, stage);
    assert.doesNotMatch(response.data.error, /secret/);
    if (stage === 'smtp') assert.match(response.data.error, /ล็อกอินไม่ผ่าน/);
    if (stage === 'settings') assert.match(response.data.error, /SMTP_PASS/);
  }
});

test('manual mail enforces permissions and validates one recipient before reading data', async () => {
  let reads = 0;
  const sent = [];
  const routes = {};
  const loan = (item, asset) =>
    Object.assign(Array(19).fill(''), {
      0: 'shared-loan',
      1: item,
      7: asset,
      9: asset,
      12: '2000-01-01',
      14: LENDING_STATUS.LOAN_PENDING,
    });
  const returned = (item, asset) =>
    Object.assign(Array(19).fill(''), {
      0: `return-${item}`,
      1: 'shared-loan',
      2: item,
      8: asset,
      10: asset,
      14: LENDING_STATUS.RETURN_PENDING,
    });
  const loans = [
    loan('mine', 'OWN-LOAN'),
    loan('other', 'PRIVATE-LOAN'),
    loan('missing', 'UNLINKED'),
  ];
  const env = {
    SMTP_HOST: 'smtp.example.com',
    SMTP_USER: 'sender@example.com',
    SMTP_PASS: 'secret',
    MAIL_FROM: 'sender@example.com',
  };
  registerMailRoutes(
    {
      post: (path, fn) => {
        routes[path] = fn;
      },
    },
    {
      env,
      lendingLedger: {
        readLedger: async () => {
          reads++;
          return {
            loans,
            loanEmails: new Map([
              ['mine', 'chosen@example.com'],
              ['other', 'other@example.com'],
            ]),
            returns: [returned('mine', 'OWN-RETURN'), returned('other', 'PRIVATE-RETURN')],
            active: loans,
          };
        },
      },
      factory: (settings) => ({ send: async (message) => sent.push({ settings, message }) }),
    },
  );
  const invoke = async (user, body, route = '/api/mail/send') => {
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      set() {},
      json(data) {
        this.data = data;
        return this;
      },
    };
    await routes[route]({ user, body }, response);
    return response;
  };
  const admin = { permissions: ['MAIL_VIEW', 'MAIL_SEND'] };
  assert.equal((await invoke(null, {})).statusCode, 401);
  assert.equal((await invoke({ permissions: ['LOAN_CREATE'] }, {})).statusCode, 403);
  for (const body of [
    { email: 'a@example.com,b@example.com', type: 'loan' },
    { email: 'a@example.com\r\nBcc:x@example.com', type: 'loan' },
    { email: 'a@example.com', type: 'unknown' },
  ])
    assert.equal((await invoke(admin, body)).statusCode, 400);
  assert.equal(reads, 0);
  assert.equal((await invoke(admin, { type: 'summary' }, '/api/mail/preview')).statusCode, 400);
  for (const type of ['loan', 'return', 'summary']) {
    const body = { email: ' Chosen@example.com ', type };
    const preview = await invoke(admin, body, '/api/mail/preview');
    const response = await invoke(admin, body);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(sent.at(-1).settings.to, ['Chosen@example.com']);
    assert.equal(preview.statusCode, 200);
    assert.deepEqual(preview.data, sent.at(-1).message);
    for (const content of [preview.data.html, preview.data.text]) {
      assert.doesNotMatch(content, /PRIVATE-LOAN|PRIVATE-RETURN|UNLINKED/);
      if (type !== 'return') assert.match(content, /OWN-LOAN/);
      if (type !== 'loan') assert.match(content, /OWN-RETURN/);
    }
    if (type === 'loan') assert.doesNotMatch(sent.at(-1).message.text, /รายการรอรับคืน/);
    if (type === 'return')
      assert.doesNotMatch(sent.at(-1).message.text, /คำขอยืมรอดำเนินการ|รายการยืมเกินกำหนด/);
  }
  const unmatched = await invoke(
    admin,
    { email: 'unmatched@example.com', type: 'summary' },
    '/api/mail/preview',
  );
  assert.equal(unmatched.statusCode, 200);
  assert.match(unmatched.data.html, /ไม่มีรายการที่ต้องดำเนินการ/);
});
