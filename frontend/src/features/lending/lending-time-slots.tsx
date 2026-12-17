'use client';
import { Radio, SimpleGrid } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Controller, type UseFormReturn } from 'react-hook-form';
import { ErrorPopup } from '@/components/core/error-popup';
import { useAuthSession } from '@/features/auth/auth-provider';
import { loansService } from '@/services/loans.service';
import type { LendingFormValues } from '@/types/lending';

export function LendingTimeSlots({
  form,
  name,
  busy,
}: {
  form: UseFormReturn<LendingFormValues>;
  name: 'pickupTime' | 'returnTime';
  busy: boolean;
}) {
  const kind = name === 'returnTime' ? 'return' : 'pickup';
  const action = kind === 'return' ? 'คืน' : 'รับ';
  const { api, user } = useAuthSession();
  const queryKey = ['appointment-times', kind, user?.id];
  const pickupTimes = useQuery({
    queryKey,
    queryFn: ({ signal }) => loansService.pickupTimes(api, kind, signal),
    enabled: !!user,
  });
  const times = pickupTimes.data?.times ?? [];
  return (
    <>
      <Controller
        name={name}
        control={form.control}
        render={({ field, fieldState }) => (
          <Radio.Group
            label={`เวลานัด${action}`}
            description={
              pickupTimes.isPending
                ? 'กำลังโหลดช่วงเวลา…'
                : !times.length
                  ? 'ไม่มีช่วงเวลาที่เปิดให้เลือก'
                  : `เลือกช่วงเวลาของวันที่นัด${action}`
            }
            withAsterisk
            name={field.name}
            value={field.value ?? ''}
            onChange={field.onChange}
            error={
              field.value && pickupTimes.data && !times.includes(field.value)
                ? `เวลานัด${action}นี้ปิดแล้ว กรุณาเลือกเวลาใหม่`
                : fieldState.error?.message
            }
          >
            <SimpleGrid cols={{ base: 2, xs: 3, sm: 4 }} spacing="xs" mt="xs">
              {times.map((time) => (
                <Radio.Card
                  key={time}
                  value={time}
                  disabled={busy}
                  radius="md"
                  p="xs"
                  ta="center"
                  style={
                    field.value === time
                      ? {
                          backgroundColor: 'var(--mantine-color-yellow-1)',
                          borderColor: 'var(--mantine-color-yellow-7)',
                          color: 'var(--mantine-color-yellow-9)',
                          fontWeight: 700,
                        }
                      : undefined
                  }
                >
                  {time} น.
                </Radio.Card>
              ))}
            </SimpleGrid>
          </Radio.Group>
        )}
      />
      <ErrorPopup error={pickupTimes.error} onRefresh={() => void pickupTimes.refetch()} />
    </>
  );
}
