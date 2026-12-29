'use client';

import { useEffect, useState } from 'react';
import {
  Accordion,
  Alert,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import {
  Bell,
  CalendarDays,
  Clock,
  Database,
  Link2,
  Megaphone,
  Settings,
  SlidersHorizontal,
  UsersRound,
} from 'lucide-react';
import { AuditPage } from '@/features/audit/audit-page';
import { MailPage } from '@/features/mail/mail-page';
import { UsersPage } from './users-page';
import { PageHeader } from '@/components/portal/page-header';
import { useAuthSession } from '@/features/auth/auth-provider';
import { AccountViewPreview } from './account-view-preview';
import { AdminPermissionsSettings } from './admin-permissions-page';
import { OcrSettings } from './ocr-settings';
import { PickupTimeSettings } from './pickup-time-settings';
import styles from './admin-settings-page.module.css';

const categories = [
  { id: 'general', label: 'ตั้งค่าทั่วไป', icon: Settings },
  { id: 'schedule', label: 'วันและเวลา', icon: CalendarDays },
  { id: 'forms', label: 'ฟอร์ม/คำขอ', icon: SlidersHorizontal },
  { id: 'account-preview', label: 'จำลองมุมมองรายบัญชี', icon: UsersRound },
  { id: 'api', label: 'การเชื่อมต่อ (API)', icon: Link2 },
  { id: 'notifications', label: 'การแจ้งเตือน', icon: Bell },
  { id: 'system', label: 'ข้อมูลระบบ', icon: Database },
] as const;

export function AdminSettingsPage() {
  const { user, can } = useAuthSession();
  if (user?.role !== 'SUPER_ADMIN' || !can('USER_MANAGE')) return null;
  return <SettingsContent />;
}

function SettingsContent() {
  const [active, setActive] = useState<(typeof categories)[number]['id']>('general');
  const [systemSection, setSystemSection] = useState<string | null>(null);
  const showSchedule = active === 'general' || active === 'schedule';

  useEffect(() => {
    if (window.location.hash === '#ocr-settings') setActive('api');
    if (window.location.hash === '#account-view-preview') setActive('account-preview');
    if (window.location.hash === '#admin-permissions')
      document.getElementById('admin-permissions')?.scrollIntoView();
  }, []);

  return (
    <section>
      <PageHeader
        title="ตั้งค่า"
        description="จัดการเวลานัดหมาย สิทธิ์ผู้ใช้งาน และการเชื่อมต่อระบบ"
      />
      <Stack gap="lg">
        <nav className={styles.categories} aria-label="หมวดการตั้งค่า">
          {categories.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={styles.category}
              aria-pressed={active === id}
              onClick={() => setActive(id)}
            >
              <Icon size={26} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>

        <SimpleGrid cols={{ base: 1, lg: active === 'general' ? 2 : 1 }} spacing="lg">
          {active === 'general' && (
            <Stack>
              <Paper withBorder radius="lg" p="lg">
                <Stack>
                  <Group gap="sm">
                    <Settings size={23} aria-hidden="true" />
                    <Text component="h2" fw={700}>
                      ตั้งค่าทั่วไปของระบบ
                    </Text>
                  </Group>
                  <TextInput label="ชื่อระบบ" value="Asset Management" readOnly />
                  <Textarea
                    label="คำอธิบายระบบ"
                    value="ระบบบริหารจัดการครุภัณฑ์ ยืม - คืน - ตรวจสอบ"
                    readOnly
                  />
                  <TextInput label="ธีมหลัก" value="#FDBE00" readOnly />
                </Stack>
              </Paper>
              <Paper withBorder radius="lg" p="lg">
                <Stack gap="sm">
                  <Group gap="sm">
                    <Megaphone size={23} aria-hidden="true" />
                    <Text component="h2" fw={700}>
                      ประกาศระบบ
                    </Text>
                  </Group>
                  <Alert color="yellow">ยังไม่เปิดใช้งานการจัดการประกาศ</Alert>
                </Stack>
              </Paper>
            </Stack>
          )}

          <div hidden={!showSchedule}>
            <Paper withBorder radius="lg" p="lg">
              <Stack>
                <Group gap="sm">
                  <Clock size={23} aria-hidden="true" />
                  <Text component="h2" fw={700}>
                    ตั้งค่าเวลานัดรับและคืน
                  </Text>
                </Group>
                <Tabs defaultValue="pickup" variant="pills" color="yellow">
                  <Tabs.List grow aria-label="ประเภทเวลานัด">
                    <Tabs.Tab value="pickup">รับ (ยืม)</Tabs.Tab>
                    <Tabs.Tab value="return">คืน</Tabs.Tab>
                  </Tabs.List>
                  <Tabs.Panel value="pickup" pt="md">
                    <PickupTimeSettings kind="pickup" />
                  </Tabs.Panel>
                  <Tabs.Panel value="return" pt="md">
                    <PickupTimeSettings kind="return" />
                  </Tabs.Panel>
                </Tabs>
              </Stack>
            </Paper>
          </div>
        </SimpleGrid>

        <div hidden={active !== 'general'}>
          <AdminPermissionsSettings />
        </div>
        {active === 'account-preview' && <AccountViewPreview />}
        {active === 'api' && <OcrSettings />}
        {active === 'forms' && <MailPage embedded />}
        {active === 'system' && (
          <Accordion
            variant="separated"
            radius="lg"
            value={systemSection}
            onChange={setSystemSection}
          >
            <Accordion.Item value="users">
              <Accordion.Control>ผู้ใช้งาน</Accordion.Control>
              <Accordion.Panel>
                {systemSection === 'users' && <UsersPage embedded />}
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="audit">
              <Accordion.Control>Audit Log</Accordion.Control>
              <Accordion.Panel>
                {systemSection === 'audit' && <AuditPage embedded />}
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        )}
        {active === 'notifications' && (
          <Paper withBorder radius="lg" p="lg">
            <Text c="dimmed">ยังไม่เปิดใช้งานการตั้งค่าหมวดนี้</Text>
          </Paper>
        )}
      </Stack>
    </section>
  );
}
