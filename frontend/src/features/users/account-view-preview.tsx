'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Group, Paper, Select, Stack, Text, TextInput } from '@mantine/core';
import { ADMIN_ACCESS_GROUPS } from '@shared/features/auth/permissions.js';
import { ErrorPopup } from '@/components/core/error-popup';
import { PageHeader } from '@/components/portal/page-header';
import { LoadingIndicator } from '@/components/ui/feedback';
import { allPortalServices, isServiceAllowed } from '@/config/navigation';
import { useAuthSession } from '@/features/auth/auth-provider';
import { usersService } from '@/services/users.service';
import { canAccess } from '@/types/account';

const previewServices = allPortalServices.filter(
  (service) => !service.planned && !service.external,
);
const sampleActions = [
  { page: 'LOAN_CREATE', actions: [{ id: 'LOAN_CREATE', label: 'ส่งคำขอยืม' }] },
  { page: 'RETURN_CREATE', actions: [{ id: 'RETURN_CREATE', label: 'ส่งคำขอคืน' }] },
  ...ADMIN_ACCESS_GROUPS,
];

export function AccountViewPreview() {
  const { api, user, previewRole } = useAuthSession();
  const allowed = user?.role === 'SUPER_ADMIN' && !previewRole;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const [openedPath, setOpenedPath] = useState('');
  const accounts = useQuery({
    queryKey: ['account-view-preview'],
    queryFn: ({ signal }) => usersService.viewPreview(api, signal),
    enabled: allowed,
  });
  if (!allowed) return null;

  const records = accounts.data?.records ?? [];
  const selected = records.find((account) => account.id === selectedId);
  const can = (permission: string) => canAccess(selected, permission);
  const menu = previewServices.filter((service) => isServiceAllowed(service, can));
  const opened = previewServices.find((service) => service.href === openedPath);
  const actions = sampleActions.find(({ page }) => page === opened?.permission)?.actions ?? [];
  const open = (nextPath: string) => {
    setPath(nextPath);
    setOpenedPath(nextPath.trim());
  };

  return (
    <section>
      <PageHeader
        title="จำลองมุมมองรายบัญชี"
        description="เลือกบัญชีเพื่อตรวจสอบเมนูและสิทธิ์ของผู้ใช้โดยไม่สลับบัญชี"
      />
      <Stack maw={760}>
        <Alert>
          ชื่อบัญชีและสิทธิ์มาจากระบบจริง รายการครุภัณฑ์เป็นตัวอย่างและปิดการทำรายการทั้งหมด
        </Alert>
        <ErrorPopup error={accounts.error} onRefresh={() => accounts.refetch()} />
        {accounts.isPending ? (
          <LoadingIndicator />
        ) : (
          <Select
            label="บัญชีที่ต้องการจำลอง"
            placeholder={records.length ? 'เลือกบัญชี' : 'ไม่มีบัญชีที่เปิดใช้งาน'}
            data={records.map(({ id, name, role }, index) => ({
              value: id,
              label: `${name || 'บัญชีไม่ระบุชื่อ'} · ${role} · ${index + 1}`,
            }))}
            value={selectedId}
            onChange={(id) => {
              setSelectedId(id);
              open('');
            }}
            searchable
            disabled={!records.length}
            nothingFoundMessage="ไม่พบบัญชี"
          />
        )}
        {selected && (
          <>
            <Paper withBorder p="md">
              <Stack>
                <Text fw={600} component="h2">
                  เมนูที่บัญชีนี้เห็น
                </Text>
                <Group gap="xs">
                  {menu.map(({ id, href, label }) => (
                    <Button key={id} variant="light" onClick={() => open(href)}>
                      {label}
                    </Button>
                  ))}
                </Group>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    open(path);
                  }}
                >
                  <Group align="end">
                    <TextInput
                      label="ทดสอบเปิดหน้าจากลิงก์"
                      placeholder="/sheets"
                      value={path}
                      onChange={(event) => setPath(event.currentTarget.value)}
                    />
                    <Button type="submit" disabled={!path.trim()}>
                      ตรวจสิทธิ์
                    </Button>
                  </Group>
                </form>
              </Stack>
            </Paper>
            {openedPath && (
              <Paper withBorder p="md" aria-live="polite">
                {!opened ? (
                  <Text>ไม่พบหน้าที่รองรับในมุมมองจำลอง</Text>
                ) : !isServiceAllowed(opened, can) ? (
                  <Text>บัญชีนี้ไม่มีสิทธิ์เปิดหน้า {opened.label}</Text>
                ) : (
                  <Stack>
                    <Text fw={600} component="h2">
                      {opened.label}
                    </Text>
                    <Text>เข้าหน้านี้ได้ · รายการตัวอย่าง IQI-001</Text>
                    <Group gap="xs">
                      {actions
                        .filter(({ id }) => can(id))
                        .map(({ id, label }) => (
                          <Button key={id} disabled>
                            {label}
                          </Button>
                        ))}
                    </Group>
                  </Stack>
                )}
              </Paper>
            )}
          </>
        )}
      </Stack>
    </section>
  );
}
