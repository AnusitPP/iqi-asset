import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MantineProvider } from '@mantine/core';
import type { ReactNode, AnchorHTMLAttributes } from 'react';
import { permissionsForRole } from '@shared/features/auth/permissions.js';
import { ApiClient } from '../src/lib/api-client';
import {
  userSchema,
  roleSchema,
  userStatusSchema,
  canAccess,
  defaultWorkspacePath,
  type AccountUser,
} from '../src/types/account';
import { AdminSettingsPage } from '../src/features/users/admin-settings-page';
import { UsersPage } from '../src/features/users/users-page';
import { AuditPage } from '../src/features/audit/audit-page';
import { MyRequestsPage } from '../src/features/my-requests/my-requests-page';
import { AuthenticatedWorkspace } from '../src/components/layout/workspace';
import { UnsavedChangesProvider } from '../src/hooks/use-unsaved';
const navigation = vi.hoisted(() => ({ path: '/loans', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.path,
  useRouter: () => navigation,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
const makeUser = (id: string, role: AccountUser['role'] = 'STAFF') =>
  userSchema.parse({
    id,
    name: id === 'owner' ? 'System Owner' : 'Staff Example',
    email: `${id}@example.invalid`,
    role,
    status: 'ACTIVE',
    permissions: permissionsForRole(role),
    created_at: '2026-10-01T00:00:00Z',
    last_login_at: '2026-11-01T08:00:00Z',
  });
let currentUser = makeUser('owner', 'SUPER_ADMIN');
let users = [makeUser('staff'), makeUser('owner', 'SUPER_ADMIN')];
const transport = vi.fn<typeof fetch>();
const api = new ApiClient(undefined, transport);
vi.mock('../src/features/auth/auth-provider', () => ({
  useAuthSession: () => ({
    api,
    user: currentUser,
    can: (permission: string) => canAccess(currentUser, permission),
    authenticated: true,
    loading: false,
    error: null,
    logoutCurrentSession: vi.fn(),
  }),
}));
function mount(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <MantineProvider env="test">
      <QueryClientProvider client={client}>
        <UnsavedChangesProvider>{children}</UnsavedChangesProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
  return { ...view, client };
}
beforeEach(() => {
  currentUser = makeUser('owner', 'SUPER_ADMIN');
  users = [makeUser('staff'), makeUser('owner', 'SUPER_ADMIN')];
  navigation.path = '/loans';
  navigation.replace.mockClear();
  transport.mockReset();
  transport.mockImplementation(async (input, options) => {
    const path = String(input);
    const url = new URL(path, 'http://fixture.invalid');
    if (url.pathname === '/api/admin/users/view-preview')
      return Response.json({ records: [makeUser('staff')] });
    if (url.pathname === '/api/admin/ocr') {
      const first = { id: 'example/first:free', name: 'First' };
      const second = { id: 'example/second:free', name: 'Second' };
      const body = options?.body ? JSON.parse(String(options.body)) : {};
      const gemini = { id: 'models/gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite' };
      if (options?.method === 'POST' && body.key === 'AQ.test-key')
        return Response.json({
          provider: 'Gemini',
          canActivate: false,
          models: [gemini],
          confirmableModelId: gemini.id,
        });
      if (options?.method === 'PUT' && body.confirmGeminiFreeTier)
        return Response.json({ model: gemini, provider: 'Gemini', keySuffix: '-key' });
      if (options?.method === 'POST')
        return Response.json({
          provider: 'OpenRouter',
          canActivate: true,
          models: [first, second],
        });
      return Response.json({
        model: options?.method === 'PUT' ? second : first,
        provider: 'OpenRouter',
        keySuffix: '1234',
      });
    }
    if (['/api/loan-pickup-times', '/api/return-times'].includes(url.pathname)) {
      const slots: Array<{ time: string; enabled: boolean }> =
        options?.method === 'PUT'
          ? JSON.parse(String(options.body)).slots
          : [{ time: '09:30', enabled: true }];
      return Response.json({
        slots,
        times: slots.filter((slot) => slot.enabled).map((slot) => slot.time),
      });
    }
    if (url.pathname === '/api/status')
      return Response.json({
        connected: true,
        csrf: 'test',
        sheets: [],
        reviewUrl: null,
        iqiItUrl: null,
      });
    if (url.pathname === '/api/admin/users') {
      const search = url.searchParams.get('search') || '';
      return Response.json({
        records: users.filter(
          (user) =>
            (!search || `${user.name} ${user.email}`.includes(search)) &&
            (!url.searchParams.get('role') || user.role === url.searchParams.get('role')) &&
            (!url.searchParams.get('status') || user.status === url.searchParams.get('status')),
        ),
      });
    }
    if (url.pathname.startsWith('/api/admin/users/')) {
      const parts = url.pathname.split('/');
      const user = users.find((candidate) => candidate.id === parts[4]);
      if (!user) return Response.json({ error: 'ไม่พบผู้ใช้' }, { status: 404 });
      if (options?.method === 'PATCH') {
        const body: unknown = JSON.parse(String(options.body));
        if (parts[5] === 'permissions')
          user.permissions = (body as { permissions: string[] }).permissions;
        if (parts[5] === 'role') user.role = roleSchema.parse((body as { role: unknown }).role);
        if (parts[5] === 'status')
          user.status = userStatusSchema.parse((body as { status: unknown }).status);
      }
      return Response.json({ user });
    }
    if (url.pathname === '/api/audit')
      return Response.json({
        records: [
          {
            id: 'audit-1',
            actor_user_id: 'staff',
            actor_name_snapshot: 'Staff Example',
            actor_email_snapshot: 'staff@example.invalid',
            action: 'LOAN_CREATED',
            entity_type: 'Loan',
            entity_id: 'L-1',
            before_data: '',
            after_data: '{"status":"requested"}',
            created_at: '2026-11-01T08:00:00Z',
          },
        ],
      });
    if (url.pathname === '/api/my-requests')
      return Response.json({
        records: [
          {
            id: 'L-1',
            kind: 'ยืม',
            name: 'Mouse',
            asset: 'A-1',
            date: '2026-11-01',
            status: 'รอดำเนินการ',
          },
        ],
      });
    throw new Error(`Unexpected request ${path}`);
  });
});
afterEach(cleanup);

it.each(['รอดำเนินการ', 'กำลังยืม', 'รอดำเนินการคืน', 'เสร็จสิ้น', 'ไม่อนุมัติ', 'ยกเลิก'])(
  'approval countdown is shown only while borrowing: %s',
  async (status) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-10T12:00:00+07:00'));
    transport.mockImplementation(async () =>
      Response.json({
        records: [
          {
            id: 'L-countdown',
            kind: 'ยืม',
            name: 'Countdown Mouse',
            asset: 'A-countdown',
            date: '2026-11-09',
            due: '2026-11-13',
            status,
          },
        ],
      }),
    );
    try {
      mount(<MyRequestsPage approvals />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'แสดงทุกสถานะ' }));
      await screen.findByText('Countdown Mouse');
      expect(screen.queryByText('เหลือ 3 วัน') !== null).toBe(status === 'กำลังยืม');
      await user.click(screen.getByRole('button', { name: 'ดูรายละเอียด' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText('เหลือ 3 วัน') !== null).toBe(status === 'กำลังยืม');
    } finally {
      vi.useRealTimers();
    }
  },
);

it('admins choose a pickup date and scrolling time, save without changing status and reopen the schedule', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T12:00:00+07:00'));
  const record = {
    id: 'L-pickup',
    kind: 'ยืม',
    name: 'Pickup Mouse',
    asset: 'A-pickup',
    date: '2026-11-09',
    status: 'รอดำเนินการ',
    notes: 'Original note',
    pickupDate: '',
    pickupTime: '',
  };
  transport.mockImplementation(async (path, options) => {
    if (options?.method === 'PATCH') {
      Object.assign(record, JSON.parse(String(options.body)));
      return Response.json({ id: record.id });
    }
    if (path === '/api/approval-requests') return Response.json({ records: [record] });
    throw new Error(`Unexpected request ${path}`);
  });
  try {
    mount(<MyRequestsPage approvals />);
    const user = userEvent.setup();
    await screen.findByText('Pickup Mouse');
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียด' }));
    const save = screen.getByRole('button', { name: 'บันทึก' });
    expect(save).toHaveProperty('disabled', true);
    await user.click(screen.getByLabelText('วันที่มารับ'));
    const day = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date('2026-11-12T12:00:00+07:00'));
    await user.click(screen.getByRole('button', { name: day }));
    expect(save).toHaveProperty('disabled', true);
    await user.click(screen.getByLabelText('ชั่วโมงมารับ'));
    await user.click(screen.getAllByRole('button', { name: '09' })[0]!);
    await user.click(screen.getByRole('button', { name: '35' }));
    await user.click(screen.getByText('Original note'));
    expect(save).toHaveProperty('disabled', false);
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(record).toMatchObject({
      status: 'รอดำเนินการ',
      pickupDate: '2026-11-12',
      pickupTime: '09:35',
    });
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียด' }));
    expect(screen.getByLabelText('ชั่วโมงมารับ')).toHaveProperty('value', '09');
    expect(screen.getByLabelText('นาทีมารับ')).toHaveProperty('value', '35');
  } finally {
    vi.useRealTimers();
  }
});

it('shows mobile user cards and opens account details without a wide table', async () => {
  const originalMatchMedia = vi.mocked(window.matchMedia).getMockImplementation()!;
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query === '(max-width: 47.99em)',
  }));
  const view = mount(<UsersPage />);
  try {
    const user = userEvent.setup();
    await screen.findByText('Staff Example');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('staff@example.invalid')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'จัดการสิทธิ์' })).toHaveLength(1);
    await user.click(screen.getAllByRole('button', { name: 'รายละเอียด' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'ข้อมูลผู้ใช้งาน' })).toBeTruthy();
  } finally {
    view.unmount();
    media.mockImplementation(originalMatchMedia);
  }
});
it('hides administrative menus for STAFF and redirects a forbidden direct route', async () => {
  currentUser = makeUser('staff');
  navigation.path = '/users';
  mount(
    <AuthenticatedWorkspace>
      <div>Private user management</div>
    </AuthenticatedWorkspace>,
  );
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/loans'));
  expect(screen.queryByText('Private user management')).toBeNull();
  expect(screen.queryByRole('link', { name: 'ผู้ใช้งาน' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Audit Log' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Dashboard' })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('กำลังโหลดข้อมูล');
});
it('filters users and edits role/status through their existing PATCH endpoints', async () => {
  mount(<UsersPage />);
  const user = userEvent.setup();
  await screen.findByText('Staff Example');
  await user.type(screen.getByLabelText('ค้นหาผู้ใช้งาน'), 'staff@');
  await user.click(screen.getByRole('button', { name: 'ค้นหา' }));
  await waitFor(() => expect(screen.queryByText('System Owner')).toBeNull());
  await user.click(screen.getByRole('button', { name: 'จัดการสิทธิ์' }));
  const dialog = await screen.findByRole('dialog');
  await user.selectOptions(await within(dialog).findByLabelText('Role'), 'ADMIN');
  await user.selectOptions(within(dialog).getByLabelText('สถานะ'), 'DISABLED');
  await user.click(within(dialog).getByRole('button', { name: 'บันทึกการเปลี่ยนแปลง' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(users[0]?.role).toBe('ADMIN');
  expect(users[0]?.status).toBe('DISABLED');
  expect(
    transport.mock.calls.filter(([, options]) => options?.method === 'PATCH').map(([path]) => path),
  ).toEqual(['/api/admin/users/staff/role', '/api/admin/users/staff/status']);
});
it('blocks ADMIN from opening user management without USER_VIEW', async () => {
  currentUser = makeUser('admin', 'ADMIN');
  currentUser.permissions = currentUser.permissions.filter(
    (permission) => permission !== 'USER_VIEW',
  );
  navigation.path = '/users';
  mount(
    <AuthenticatedWorkspace>
      <UsersPage />
    </AuthenticatedWorkspace>,
  );
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/loans'));
  expect(screen.queryByRole('heading', { name: 'ผู้ใช้งาน' })).toBeNull();
  expect(transport.mock.calls.some(([path]) => String(path).startsWith('/api/admin/users'))).toBe(
    false,
  );
});
it('keeps the sole SUPER_ADMIN read-only', async () => {
  mount(<UsersPage />);
  await screen.findByText('System Owner');
  const row = screen.getByText('System Owner').closest('tr');
  expect(row).toBeTruthy();
  if (!row) throw new Error('Owner row missing');
  expect(within(row).queryByRole('button', { name: 'จัดการสิทธิ์' })).toBeNull();
  await userEvent.setup().click(within(row).getByRole('button', { name: 'รายละเอียด' }));
  expect(await screen.findByText(/บัญชีหลักของระบบ/)).toBeTruthy();
  expect(screen.queryByLabelText('Role')).toBeNull();
});
it('stops user access changes and cache updates after leaving the session', async () => {
  const defaultTransport = transport.getMockImplementation();
  if (!defaultTransport) throw new Error('Missing fixture transport');
  let finishRole: ((response: Response) => void) | undefined;
  transport.mockImplementation((path, options) => {
    if (options?.method === 'PATCH')
      return new Promise<Response>((resolve) => {
        finishRole = resolve;
      });
    return defaultTransport(path, options);
  });
  const view = mount(<UsersPage />);
  await screen.findByText('Staff Example');
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'จัดการสิทธิ์' }));
  const dialog = await screen.findByRole('dialog');
  await user.selectOptions(await within(dialog).findByLabelText('Role'), 'ADMIN');
  await user.selectOptions(within(dialog).getByLabelText('สถานะ'), 'DISABLED');
  await user.click(within(dialog).getByRole('button', { name: 'บันทึกการเปลี่ยนแปลง' }));
  await waitFor(() => expect(finishRole).toBeDefined());
  view.unmount();
  view.client.removeQueries();
  await act(async () => {
    finishRole?.(Response.json({ user: { ...makeUser('staff'), role: 'ADMIN' } }));
  });
  expect(transport.mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(1);
  expect(view.client.getQueryData(['user', 'staff'])).toBeUndefined();
});
it('filters audit entries and shows before/after data as text', async () => {
  mount(<AuditPage />);
  const user = userEvent.setup();
  await screen.findByText('L-1');
  await user.click(screen.getByRole('button', { name: 'ดูรายละเอียด' }));
  expect(await screen.findByText(/"status": "requested"/)).toBeTruthy();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดหน้าต่าง' }));
  await user.type(screen.getByLabelText('ค้นหาประวัติ'), 'missing');
  expect(screen.getByText(/ไม่พบรายการที่ตรงกับตัวกรอง/)).toBeTruthy();
});
it('paginates mobile audit cards, opens details and resets the page when filtering', async () => {
  const originalMatchMedia = vi.mocked(window.matchMedia).getMockImplementation()!;
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query === '(max-width: 47.99em)',
  }));
  const originalTransport = transport.getMockImplementation()!;
  transport.mockImplementation(async (input, options) => {
    const response = await originalTransport(input, options);
    if (input !== '/api/audit') return response;
    const data = await response.json();
    return Response.json({
      records: Array.from({ length: 11 }, (_, index) => ({
        ...data.records[0],
        id: `audit-${index}`,
        entity_id: `ENTITY-${index}`,
      })),
    });
  });
  const view = mount(<AuditPage />);
  try {
    const user = userEvent.setup();
    await screen.findByText(/ENTITY-0$/);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'ดูรายละเอียด' })).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: 'ถัดไป' }));
    expect(screen.getByText(/ENTITY-10$/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียด' }));
    expect(await screen.findByText(/"status": "requested"/)).toBeTruthy();
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดหน้าต่าง' }),
    );
    await user.type(screen.getByLabelText('ค้นหาประวัติ'), 'ENTITY-0');
    expect(screen.getByText('หน้า 1 / 1')).toBeTruthy();
    expect(screen.getByText(/ENTITY-0$/)).toBeTruthy();
  } finally {
    view.unmount();
    media.mockImplementation(originalMatchMedia);
  }
});
it('loads own requests with the current API contract', async () => {
  currentUser = makeUser('staff');
  mount(<MyRequestsPage />);
  const user = userEvent.setup();
  expect(await screen.findByText('Mouse')).toBeTruthy();
  const currentOnly = screen.getByRole('checkbox', { name: 'แสดงรายการที่ยืมปัจจุบัน' });
  expect((currentOnly as HTMLInputElement).checked).toBe(false);
  expect(
    (screen.getByRole('checkbox', { name: 'แสดงรายการที่เสร็จสิ้น' }) as HTMLInputElement).checked,
  ).toBe(false);
  await user.click(currentOnly);
  expect(screen.queryByText('Mouse')).toBeNull();
  await user.click(currentOnly);
  expect(await screen.findByText('Mouse')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('พบ 1 รายการ');
  await user.type(screen.getByLabelText('ค้นหารายการของฉัน'), 'A-1');
  expect(screen.getByText('Mouse')).toBeTruthy();
  await user.clear(screen.getByLabelText('ค้นหารายการของฉัน'));
  await user.type(screen.getByLabelText('ค้นหารายการของฉัน'), 'missing');
  expect(screen.queryByText('Mouse')).toBeNull();
  expect(screen.getByText('ไม่พบรายการที่ตรงกับตัวกรอง')).toBeTruthy();
});
it('paginates own requests after filtering and resets the page for a new search', async () => {
  currentUser = makeUser('staff');
  transport.mockResolvedValue(
    Response.json({
      records: Array.from({ length: 13 }, (_, i) => ({
        id: `L-${i}`,
        kind: 'ยืม',
        name: `Device ${i + 1}`,
        status: 'กำลังยืม',
        order: 13 - i,
      })),
    }),
  );
  mount(<MyRequestsPage />);
  const user = userEvent.setup();
  await screen.findByText('Device 1');
  expect(screen.getAllByRole('button', { name: 'ดูรายละเอียด' })).toHaveLength(12);
  expect(screen.queryByText('Device 13')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'ถัดไป' }));
  expect(screen.getByText('Device 13')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'ดูรายละเอียด' })).toHaveLength(1);
  await user.type(screen.getByLabelText('ค้นหารายการของฉัน'), 'Device 1');
  expect(screen.getByText('Device 1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'ถัดไป' })).toBeNull();
});
it('shows pending requests by default, optionally shows completed requests, hides duplicate returns, and shows blue return-pending text', async () => {
  currentUser = makeUser('staff');
  const records = [
    ...['ยกเลิก', 'ไม่อนุมัติ'].map((status) => ({
      id: status,
      kind: 'ยืม',
      name: status + ' Monitor',
      status,
      date: '2020-01-01',
      due: '2020-01-02',
      completed: false,
    })),
    { id: 'L-pending', kind: 'ยืม', name: 'Pending Monitor', asset: 'A1', status: 'รอดำเนินการ' },
    {
      id: 'L-waiting',
      itemId: 'item-2',
      kind: 'ยืม',
      name: 'Waiting Monitor',
      asset: 'A2',
      status: 'รอดำเนินการคืน',
      date: '2026-11-12',
      due: '2026-11-12',
    },
    {
      id: 'R-waiting',
      loanId: 'L-waiting',
      itemId: 'item-2',
      kind: 'คืน',
      name: 'Duplicate Return',
      asset: 'A2',
      status: 'รอดำเนินการ',
      completed: true,
    },
    {
      id: 'L-done',
      kind: 'ยืม',
      name: 'Completed Monitor',
      asset: 'A3',
      status: 'เสร็จสิ้น',
      completed: true,
    },
  ];
  transport.mockResolvedValue(Response.json({ records }));
  mount(<MyRequestsPage />);
  const user = userEvent.setup();
  await screen.findByText('Waiting Monitor');
  expect(screen.getByText('Pending Monitor')).toBeTruthy();
  expect(screen.queryByText('Completed Monitor')).toBeNull();
  expect(screen.queryByText('ยกเลิก Monitor')).toBeNull();
  expect(screen.queryByText('ไม่อนุมัติ Monitor')).toBeNull();
  expect(screen.queryByText('Duplicate Return')).toBeNull();
  const card = within(
    screen.getByText('Waiting Monitor').closest('.mantine-Paper-root') as HTMLElement,
  );
  expect(card.queryByRole('progressbar')).toBeNull();
  expect(card.queryByText('กำหนดคืนวันนี้')).toBeNull();
  expect(
    card
      .getAllByText('รอดำเนินการ')
      .some((element) => element.style.color === 'var(--mantine-color-blue-text)'),
  ).toBe(true);
  await user.click(screen.getByRole('checkbox', { name: 'แสดงรายการที่เสร็จสิ้น' }));
  expect(screen.getByText('Completed Monitor')).toBeTruthy();
  for (const status of ['ยกเลิก', 'ไม่อนุมัติ']) {
    const closedCard = within(
      screen.getByText(status + ' Monitor').closest('.mantine-Paper-root') as HTMLElement,
    );
    expect(closedCard.queryByText(/เกินกำหนด/)).toBeNull();
    await user.click(closedCard.getByRole('button', { name: 'ดูรายละเอียด' }));
    expect(within(screen.getByRole('dialog')).queryByText(/เกินกำหนด/)).toBeNull();
    await user.keyboard('{Escape}');
  }
  await user.click(screen.getByRole('checkbox', { name: 'แสดงรายการที่เสร็จสิ้น' }));
  expect(screen.queryByText('Completed Monitor')).toBeNull();
  expect(screen.getByText('Pending Monitor')).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: 'แสดงรายการที่ยืมปัจจุบัน' }));
  expect(screen.queryByText('Pending Monitor')).toBeNull();
  expect(screen.getByText('Waiting Monitor')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'ล้างตัวกรอง' }));
  expect(screen.queryByText('Completed Monitor')).toBeNull();
  expect(screen.getByText('Pending Monitor')).toBeTruthy();
});
it('derives landing pages and permissions from server-issued grants', () => {
  expect(defaultWorkspacePath()).toBe('/loans');
  expect(canAccess(makeUser('staff'), 'USER_MANAGE')).toBe(false);
});
it('does not restore revoked capabilities from stale or overbroad cached grants', () => {
  const staleStaff = {
    ...makeUser('staff'),
    permissions: ['ASSET_VIEW', 'LOAN_CREATE', 'LOAN_VIEW_OWN', 'RETURN_CREATE', '*'],
  };
  expect(canAccess(staleStaff, 'ASSET_VIEW')).toBe(false);
  expect(canAccess(staleStaff, 'AUDIT_VIEW')).toBe(false);
  expect(canAccess(staleStaff, 'USER_MANAGE')).toBe(false);
  expect(canAccess(staleStaff, 'LOAN_CREATE')).toBe(true);
  const staleAdmin = { ...makeUser('admin', 'ADMIN'), permissions: ['*', 'AUDIT_VIEW'] };
  expect(canAccess(staleAdmin, 'AUDIT_VIEW')).toBe(false);
  expect(canAccess(staleAdmin, 'USER_MANAGE')).toBe(false);
  expect(canAccess(staleAdmin, 'USER_VIEW')).toBe(true);
  expect(canAccess(staleAdmin, 'PORTAL_HOME_VIEW')).toBe(true);
});

it('lets only the Super Admin save page and action permissions for one admin', async () => {
  users.push(makeUser('admin', 'ADMIN'));
  mount(<AdminSettingsPage />);
  expect(screen.queryByRole('button', { name: 'สิทธิ์ผู้ใช้งาน' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'จัดการสิทธิ์แอดมิน' })).toBeNull();
  const picker = await screen.findByRole('combobox', { name: 'แอดมิน' });
  await userEvent.click(picker);
  await userEvent.click(await screen.findByRole('option', { name: /admin@example/ }));
  const sheets = within(screen.getByRole('group', { name: 'ไฟล์ Google Sheets' }));
  const mail = within(screen.getByRole('group', { name: 'ส่งอีเมล' }));
  expect(sheets.getByRole('checkbox', { name: 'เพิ่มรายการ' })).toHaveProperty('checked', false);
  expect(sheets.getByRole('checkbox', { name: 'ย้ายรายการไปถังขยะ' })).toHaveProperty(
    'checked',
    false,
  );
  await userEvent.click(sheets.getByRole('checkbox', { name: 'เพิ่มรายการ' }));
  await userEvent.click(mail.getByRole('checkbox', { name: 'เข้าหน้า' }));
  expect(mail.getByRole('checkbox', { name: 'ส่งอีเมล' })).toHaveProperty('disabled', true);
  await userEvent.click(screen.getByRole('button', { name: 'บันทึกสิทธิ์' }));
  expect(await screen.findByText('บันทึกสิทธิ์แล้ว')).toBeTruthy();
  expect(users.find((user) => user.id === 'admin')?.permissions).toContain('SHEETS_ADD');
  expect(users.find((user) => user.id === 'admin')?.permissions).not.toContain('MAIL_SEND');
  expect(users.find((user) => user.id === 'owner')?.permissions).toEqual(['*']);
});

it('adds and toggles pickup times in settings', async () => {
  mount(<AdminSettingsPage />);
  const actor = userEvent.setup();
  const pickup = within(screen.getByRole('region', { name: 'ตั้งค่าเวลานัดรับ' }));
  await actor.click(await pickup.findByLabelText('เปิดเวลา 09:30 น.'));
  await actor.click(screen.getByRole('tab', { name: 'คืน' }));
  const returning = within(screen.getByRole('region', { name: 'ตั้งค่าเวลานัดคืน' }));
  expect(await returning.findByLabelText('เปิดเวลา 09:30 น.')).toHaveProperty('checked', true);
  await actor.click(screen.getByRole('tab', { name: 'รับ (ยืม)' }));
  fireEvent.change(pickup.getByLabelText('เวลาใหม่'), { target: { value: '12:15' } });
  await actor.click(pickup.getByRole('button', { name: 'เพิ่มเวลา' }));
  expect(pickup.getByLabelText('เปิดเวลา 12:15 น.')).toHaveProperty('checked', true);
  await actor.click(pickup.getByRole('button', { name: 'บันทึกเวลานัดรับ' }));
  await screen.findByText('บันทึกเวลานัดรับแล้ว');
  const request = transport.mock.calls.find(
    ([path, options]) => path === '/api/loan-pickup-times' && options?.method === 'PUT',
  );
  expect(JSON.parse(String(request?.[1]?.body))).toEqual({
    slots: [
      { time: '09:30', enabled: false },
      { time: '12:15', enabled: true },
    ],
  });
});

it('checks a staff path in preview without opening the real page', async () => {
  const actor = userEvent.setup();
  mount(<AdminSettingsPage />);
  await actor.click(screen.getByRole('button', { name: 'จำลองมุมมองรายบัญชี' }));
  await actor.click(await screen.findByPlaceholderText('เลือกบัญชี'));
  await actor.click(await screen.findByRole('option', { name: /Staff Example/ }));
  await actor.type(screen.getByLabelText('ทดสอบเปิดหน้าจากลิงก์'), '/sheets');
  await actor.click(screen.getByRole('button', { name: 'ตรวจสิทธิ์' }));
  expect(screen.getByText(/บัญชีนี้ไม่มีสิทธิ์เปิดหน้า/)).toBeTruthy();
  expect(
    transport.mock.calls.filter(([path]) => path === '/api/admin/users/view-preview'),
  ).toHaveLength(1);
});

it('selects the primary OCR model from the saved key on the admin page', async () => {
  const user = userEvent.setup();
  mount(<AdminSettingsPage />);
  await user.click(screen.getByRole('button', { name: 'การเชื่อมต่อ (API)' }));
  await user.click(await screen.findByRole('button', { name: 'เลือกโมเดลจากคีย์ที่บันทึกไว้' }));
  await user.click(await screen.findByRole('combobox', { name: 'โมเดลฟรีที่รองรับรูปภาพ' }));
  await user.click(await screen.findByRole('option', { name: 'Second' }));
  await user.click(screen.getByRole('button', { name: 'ยืนยันใช้เป็นโมเดลหลัก' }));
  await screen.findByText('โมเดลหลัก: Second');
  expect(screen.getByText('ผู้ให้บริการที่ใช้อยู่: OpenRouter')).toBeTruthy();
  expect(screen.getByText('API key: ••••1234')).toBeTruthy();
  expect(
    transport.mock.calls
      .filter(
        ([url, options]) =>
          String(url) === '/api/admin/ocr' && ['POST', 'PUT'].includes(options?.method ?? ''),
      )
      .map(([, options]) => JSON.parse(String(options?.body))),
  ).toEqual([{ useSavedKey: true }, { useSavedKey: true, modelId: 'example/second:free' }]);
});

it('requires the Free Tier confirmation before saving Gemini as the OCR model', async () => {
  const user = userEvent.setup();
  mount(<AdminSettingsPage />);
  await user.click(screen.getByRole('button', { name: 'การเชื่อมต่อ (API)' }));
  await user.type(await screen.findByLabelText('API key'), 'AQ.test-key');
  await user.click(screen.getByRole('button', { name: 'ตรวจสอบคีย์' }));
  const confirm = await screen.findByRole('button', { name: 'ยืนยันใช้เป็นโมเดลหลัก' });
  expect(confirm).toHaveProperty('disabled', true);
  await user.click(screen.getByRole('checkbox', { name: /Free Tier/ }));
  expect(confirm).toHaveProperty('disabled', false);
  await user.click(confirm);
  await screen.findByText('โมเดลหลัก: Gemini 3.1 Flash Lite');
  expect(screen.getByText('ผู้ให้บริการที่ใช้อยู่: Gemini')).toBeTruthy();
  expect(screen.getByText('API key: ••••-key')).toBeTruthy();
});

it('does not expose system settings to a regular admin', () => {
  currentUser = makeUser('admin', 'ADMIN');
  mount(<AdminSettingsPage />);
  expect(screen.queryByRole('navigation', { name: 'หมวดการตั้งค่า' })).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

it('loads users and audit only when opened in system information and puts mail under forms', async () => {
  const actor = userEvent.setup();
  mount(<AdminSettingsPage />);
  await actor.click(screen.getByRole('button', { name: 'ข้อมูลระบบ' }));
  expect(screen.queryByRole('heading', { name: 'ผู้ใช้งาน' })).toBeNull();
  expect(screen.queryByText('บัญชีผู้ใช้งาน')).toBeNull();
  expect(transport.mock.calls.some(([path]) => path === '/api/audit')).toBe(false);

  await actor.click(screen.getByRole('button', { name: 'ผู้ใช้งาน' }));
  await screen.findByText('บัญชีผู้ใช้งาน');
  expect(transport.mock.calls.some(([path]) => path === '/api/audit')).toBe(false);

  await actor.click(screen.getByRole('button', { name: 'Audit Log' }));
  await waitFor(() =>
    expect(transport.mock.calls.some(([path]) => path === '/api/audit')).toBe(true),
  );
  expect(screen.queryByText('บัญชีผู้ใช้งาน')).toBeNull();

  await actor.click(screen.getByRole('button', { name: 'ฟอร์ม/คำขอ' }));
  expect(screen.getByRole('heading', { name: 'ส่งอีเมล' })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'อีเมลผู้รับ' })).toBeTruthy();
  expect(transport.mock.calls.some(([path]) => path === '/api/mail/send')).toBe(false);
});
