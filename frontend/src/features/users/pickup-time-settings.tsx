'use client';
import { useState } from 'react';
import { Button, Group, Paper, Stack, Switch, Text } from '@mantine/core';
import { TimeInput } from '@mantine/dates';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PICKUP_TIME_PATTERN } from '@shared/features/lending/formConstants.js';
import { ErrorPopup } from '@/components/core/error-popup';
import { useAuthSession } from '@/features/auth/auth-provider';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved';
import { loansService, type AppointmentKind, type PickupSlot } from '@/services/loans.service';

export function PickupTimeSettings({ kind }: { kind: AppointmentKind }) {
  const label = kind === 'return' ? 'เวลานัดคืน' : 'เวลานัดรับ';
  const title = `ตั้งค่า${label}`;
  const { api, user } = useAuthSession();
  const client = useQueryClient();
  const key = ['admin-appointment-slots', kind, user?.id];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => loansService.pickupSlots(api, kind, signal),
  });
  const [draft, setDraft] = useState<PickupSlot[] | null>(null);
  const [newTime, setNewTime] = useState('');
  const [saved, setSaved] = useState(false);
  const slots = draft ?? query.data?.slots ?? [];
  const alreadyAdded = slots.some((slot) => slot.time === newTime);
  useUnsavedChangesGuard(draft !== null);
  const save = useMutation({
    mutationFn: (updated: PickupSlot[]) => loansService.savePickupSlots(api, kind, updated),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      void client.invalidateQueries({ queryKey: ['appointment-times', kind] });
      setDraft(null);
      setSaved(true);
    },
  });
  return (
    <Paper component="section" aria-label={title} withBorder radius="lg" p="lg">
      <Stack>
        <Text component="h2" fw={700}>
          {title}
        </Text>
        <Text size="sm" c="dimmed">
          {kind === 'return' ? 'ฟอร์มคืน' : 'ฟอร์มยืม'}จะแสดงเฉพาะช่วงเวลาที่เปิดใช้
        </Text>
        <ErrorPopup error={query.error} onRefresh={() => query.refetch()} />
        {query.isPending && <Text role="status">กำลังโหลด{label}…</Text>}
        {query.data && (
          <>
            {slots.map(({ time, enabled }) => (
              <Switch
                key={time}
                label={`เปิดเวลา ${time} น.`}
                checked={enabled}
                disabled={save.isPending}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setDraft(
                    slots.map((slot) => (slot.time === time ? { time, enabled: checked } : slot)),
                  );
                  setSaved(false);
                }}
              />
            ))}
            <Group align="end">
              <TimeInput
                label="เวลาใหม่"
                value={newTime}
                disabled={save.isPending}
                error={alreadyAdded ? 'มีช่วงเวลานี้แล้ว' : undefined}
                onChange={(event) => setNewTime(event.currentTarget.value)}
              />
              <Button
                type="button"
                variant="light"
                disabled={save.isPending || !PICKUP_TIME_PATTERN.test(newTime) || alreadyAdded}
                onClick={() => {
                  setDraft(
                    [...slots, { time: newTime, enabled: true }].sort((a, b) =>
                      a.time.localeCompare(b.time),
                    ),
                  );
                  setNewTime('');
                  setSaved(false);
                }}
              >
                เพิ่มเวลา
              </Button>
            </Group>
            <ErrorPopup error={save.error} />
            {saved && <Text role="status">บันทึก{label}แล้ว</Text>}
            <Button
              type="button"
              disabled={!draft}
              loading={save.isPending}
              onClick={() => {
                if (draft) save.mutate(draft);
              }}
            >
              บันทึก{label}
            </Button>
          </>
        )}
      </Stack>
    </Paper>
  );
}
