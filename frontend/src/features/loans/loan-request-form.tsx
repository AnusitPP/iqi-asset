'use client';
import { bangkokIsoDate } from '@shared/core/extensions/dates.js';
import { Button, Group, SimpleGrid, Stack, Textarea } from '@mantine/core';
import { LendingTimeSlots } from '@/features/lending/lending-time-slots';
import { DatePickerInput } from '@mantine/dates';
import { Controller } from 'react-hook-form';
import { CalendarDays } from 'lucide-react';
import 'dayjs/locale/th';
import { LOAN_TERMS, LOAN_NOTES } from '@shared/features/lending/formConstants.js';
import dayjs from 'dayjs';
import { loanFormSchema } from '@/types/lending';
import { loansService } from '@/services/loans.service';
import { LendingRequestForm } from '@/features/lending/lending-request-form';
import {
  useLendingRequestForm,
  type SubmitLendingRequest,
} from '@/features/lending/use-lending-request-form';

const submitLoanRequest: SubmitLendingRequest = (api, values, selection) =>
  loansService.submitLoanRequest(api, { ...loanFormSchema.parse(values), ...selection });

export function LoanRequestForm() {
  const request = useLendingRequestForm({
    mode: 'loan',
    requestName: 'คำร้องยืม',
    submitRequest: submitLoanRequest,
  });
  const { form, busy } = request;
  const start = form.watch('start');
  const dueDate = form.watch('due');
  const today = bangkokIsoDate();
  const earliestReturn = start && start > today ? start : today;
  const latestReturn = dayjs(earliestReturn).add(7, 'day').format('YYYY-MM-DD');

  return (
    <LendingRequestForm
      request={request}
      title="ยืมครุภัณฑ์"
      sectionTitle="ส่วนที่ 1 : ยืมครุภัณฑ์คอมพิวเตอร์ หรือยืมวัสดุด้านเทคโนโลยีสารสนเทศ"
      terms={[LOAN_TERMS, ...LOAN_NOTES]}
    >
      <Stack gap="xs">
        <Textarea
          label="เหตุผล หรือวัตถุประสงค์"
          withAsterisk
          maxLength={500}
          {...form.register('purpose')}
          error={form.formState.errors.purpose?.message}
          disabled={busy}
        />

        <Group gap="xs">
          {['ใช้ในสำนักงาน', 'ออกนอกสถานที่'].map((purpose) => (
            <Button
              key={purpose}
              type="button"
              size="xs"
              variant={form.watch('purpose') === purpose ? 'filled' : 'light'}
              disabled={busy}
              aria-pressed={form.watch('purpose') === purpose}
              onClick={() =>
                form.setValue('purpose', purpose, { shouldDirty: true, shouldValidate: true })
              }
            >
              {purpose}
            </Button>
          ))}
        </Group>
      </Stack>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        {(['start', 'due'] as const).map((name) => (
          <Controller
            key={name}
            name={name}
            control={form.control}
            render={({ field, fieldState }) => (
              <DatePickerInput
                label={name === 'start' ? 'วันที่ต้องการยืม' : 'กำหนดวันส่งคืน'}
                description={name === 'due' ? 'คืนภายใน 7 วันนับจากวันที่ยืม' : undefined}
                minDate={name === 'start' ? today : earliestReturn}
                maxDate={name === 'due' ? latestReturn : undefined}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                styles={{
                  description: {
                    color: 'var(--mantine-color-yellow-8)',
                    fontSize: 12,
                    marginTop: 4,
                  },
                }}
                withAsterisk
                placeholder="เลือกวันที่"
                locale="th"
                valueFormat="DD MMMM YYYY"
                firstDayOfWeek={0}
                value={field.value || null}
                onChange={(value) => {
                  const date = value ? dayjs(value).format('YYYY-MM-DD') : '';
                  form.setValue(name, date, {
                    shouldDirty: true,
                    shouldTouch: true,
                    shouldValidate: true,
                  });
                  if (name === 'start') {
                    const due = form.getValues('due');
                    if (
                      !date ||
                      (due && (due < date || due > dayjs(date).add(7, 'day').format('YYYY-MM-DD')))
                    )
                      form.setValue('due', '', { shouldDirty: true, shouldValidate: true });
                    else if (due) void form.trigger('due');
                  }
                  if (form.getValues('pickupDate')) void form.trigger('pickupDate');
                }}
                onBlur={field.onBlur}
                ref={field.ref}
                error={fieldState.error?.message}
                disabled={busy}
                clearable
                leftSection={<CalendarDays size={16} aria-hidden="true" />}
                popoverProps={{ withinPortal: true, zIndex: 400, radius: 'lg', shadow: 'md' }}
                previousLabel="เดือนก่อนหน้า"
                nextLabel="เดือนถัดไป"
              />
            )}
          />
        ))}
      </SimpleGrid>
      <Controller
        name="pickupDate"
        control={form.control}
        render={({ field, fieldState }) => (
          <DatePickerInput
            label="วันที่นัดรับ"
            description="เลือกได้ตั้งแต่วันนี้ถึงวันกำหนดคืน"
            placeholder="เลือกวันที่นัดรับ"
            minDate={today}
            maxDate={dueDate || undefined}
            locale="th"
            valueFormat="DD MMMM YYYY"
            value={field.value || start || null}
            onChange={(value) => field.onChange(value ? dayjs(value).format('YYYY-MM-DD') : '')}
            onBlur={field.onBlur}
            ref={field.ref}
            error={fieldState.error?.message}
            disabled={busy || !dueDate || dueDate < today}
            leftSection={<CalendarDays size={16} aria-hidden="true" />}
            popoverProps={{ withinPortal: true, zIndex: 400 }}
            previousLabel="เดือนก่อนหน้า"
            nextLabel="เดือนถัดไป"
          />
        )}
      />
      <LendingTimeSlots form={form} name="pickupTime" busy={busy} />
    </LendingRequestForm>
  );
}
