import type { ApiClient } from '@/lib/api-client';
import { z } from 'zod';
import { lendingResultSchema, type LoanRequestInput } from '@/types/lending';
const pickupTimesSchema = z.object({ times: z.array(z.string()) });
const pickupSlotsSchema = pickupTimesSchema.extend({
  slots: z.array(z.object({ time: z.string(), enabled: z.boolean() })),
});
export type PickupSlot = z.infer<typeof pickupSlotsSchema>['slots'][number];
export type AppointmentKind = 'pickup' | 'return';
const appointmentPath = {
  pickup: '/api/loan-pickup-times',
  return: '/api/return-times',
};

export const loansService = {
  pickupTimes(api: ApiClient, kind: AppointmentKind, signal?: AbortSignal) {
    return api.request(appointmentPath[kind], pickupTimesSchema, { signal });
  },
  pickupSlots(api: ApiClient, kind: AppointmentKind, signal?: AbortSignal) {
    return api.request(appointmentPath[kind], pickupSlotsSchema, { signal });
  },
  savePickupSlots(api: ApiClient, kind: AppointmentKind, slots: PickupSlot[]) {
    return api.request(appointmentPath[kind], pickupSlotsSchema, {
      method: 'PUT',
      body: { slots },
    });
  },
  submitLoanRequest(api: ApiClient, body: LoanRequestInput) {
    return api.request('/api/loans', lendingResultSchema, { method: 'POST', body });
  },
};
