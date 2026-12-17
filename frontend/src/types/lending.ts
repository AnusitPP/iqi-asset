import { bangkokIsoDate } from '@shared/core/extensions/dates.js';
import { z } from 'zod';
import { FORM_TEAMS, PICKUP_TIME_PATTERN } from '@shared/features/lending/formConstants.js';
import { isIsoCalendarDate } from '@shared/core/extensions/dates.js';

export const catalogRecordSchema = z.object({
  row: z.number().int(),
  asset: z.string().min(1),
  serial: z.string(),
  name: z.string(),
  category: z.string().optional(),
  photo: z.string().optional(),
  team: z.string().optional(),
  loanId: z.string().optional(),
  start: z.string().optional(),
  due: z.string().optional(),
  status: z.string().optional(),
  borrower: z.string().optional(),
  borrowerNickname: z.string().optional(),
  purpose: z.string().optional(),
  notes: z.string().optional(),
  adminComment: z.string().optional(),
});
export const catalogSchema = z.object({ records: z.array(catalogRecordSchema) });
export type CatalogRecord = z.infer<typeof catalogRecordSchema>;
export const lendingResultSchema = z.object({
  id: z.string().min(1),
  unchanged: z.boolean().optional(),
  mailNotification: z.enum(['sent', 'failed']).optional(),
});
const requiredText = (maximum: number) =>
  z.string().trim().min(1, 'กรุณากรอกข้อมูล').max(maximum, `กรอกได้ไม่เกิน ${maximum} ตัวอักษร`);
const calendarDate = z.string().refine(isIsoCalendarDate, 'กรุณาระบุวันที่ให้ถูกต้อง');
const commonFields = {
  borrower: requiredText(200),
  team: z.string().refine((value) => FORM_TEAMS.includes(value), 'กรุณาเลือกทีมจากรายการ'),
  notes: z.string().max(2000, 'หมายเหตุยาวเกิน 2000 ตัวอักษร'),
};
const serviceFields = {
  serviceMode: z.boolean().optional(),
  email: z.string().trim().max(254, 'อีเมลยาวเกินกำหนด').optional(),
};
export const loanFormSchema = z
  .object({
    ...commonFields,
    ...serviceFields,
    purpose: requiredText(500),
    start: calendarDate,
    due: calendarDate,
    pickupDate: z.string().optional(),
    pickupTime: z.string().optional(),
  })
  .superRefine((values, context) => {
    if (!values.pickupTime)
      context.addIssue({ code: 'custom', path: ['pickupTime'], message: 'กรุณาเลือกเวลานัดรับ' });
    if (values.serviceMode && !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(values.email || ''))
      context.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'กรุณาระบุอีเมลผู้ยืมให้ถูกต้อง',
      });
    const today = bangkokIsoDate();
    if (
      values.pickupDate &&
      (!isIsoCalendarDate(values.pickupDate) ||
        values.pickupDate < today ||
        (isIsoCalendarDate(values.due) && values.pickupDate > values.due))
    )
      context.addIssue({
        code: 'custom',
        path: ['pickupDate'],
        message: 'กรุณาเลือกวันที่นัดรับตั้งแต่วันนี้ถึงวันกำหนดคืน',
      });
    if (isIsoCalendarDate(values.start) && values.start < today)
      context.addIssue({ code: 'custom', path: ['start'], message: 'วันที่ยืมต้องไม่ย้อนหลัง' });
    if (
      isIsoCalendarDate(values.start) &&
      isIsoCalendarDate(values.due) &&
      (Date.parse(values.due) - Date.parse(values.start)) / 86400000 > 7
    )
      context.addIssue({
        code: 'custom',
        path: ['due'],
        message: 'กำหนดคืนต้องไม่เกิน 7 วันหลังวันยืม',
      });
    if (
      isIsoCalendarDate(values.start) &&
      isIsoCalendarDate(values.due) &&
      values.due < values.start
    )
      context.addIssue({
        code: 'custom',
        path: ['due'],
        message: 'กำหนดคืนต้องไม่ก่อนวันที่ยืม',
      });
  });
export const returnFormSchema = z.object({
  ...commonFields,
  date: calendarDate,
  returnTime: z.string().regex(PICKUP_TIME_PATTERN, 'กรุณาเลือกเวลานัดคืน'),
});
export type LoanFormValues = z.infer<typeof loanFormSchema>;
export type ReturnFormValues = z.infer<typeof returnFormSchema>;
export type LendingSelection = {
  requestId: string;
  category: string;
  selectedAsset: { asset: string; serial: string };
  identifier: string;
};
export type LoanRequestInput = LoanFormValues & LendingSelection;
export type ReturnRequestInput = ReturnFormValues & LendingSelection;

export const lendingFormSchema = z
  .object({
    mode: z.enum(['loan', 'return']),
    ...commonFields,
    ...serviceFields,
    purpose: z.string(),
    start: z.string(),
    due: z.string(),
    pickupDate: z.string().optional(),
    pickupTime: z.string().optional(),
    date: z.string(),
    returnTime: z.string(),
  })
  .superRefine((values, context) => {
    const result =
      values.mode === 'loan'
        ? loanFormSchema.safeParse(values)
        : returnFormSchema.safeParse(values);
    if (!result.success)
      for (const issue of result.error.issues)
        context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
export type LendingFormValues = z.infer<typeof lendingFormSchema>;
