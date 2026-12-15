import type { ApiClient } from '@/lib/api-client';
import { z } from 'zod';
import {
  usersSchema,
  userDetailSchema,
  userSchema,
  type AccountRole,
  type AccountStatus,
} from '@/types/account';
const viewPreviewSchema = z.object({
  records: z.array(
    userSchema.pick({ id: true, name: true, permissions: true }).extend({
      role: z.enum(['ADMIN', 'STAFF']),
    }),
  ),
});
export const usersService = {
  viewPreview(api: ApiClient, signal?: AbortSignal) {
    return api.request('/api/admin/users/view-preview', viewPreviewSchema, { signal });
  },
  list(
    api: ApiClient,
    filters: { search: string; role: string; status: string },
    signal?: AbortSignal,
  ) {
    return api.request('/api/admin/users?' + new URLSearchParams(filters), usersSchema, { signal });
  },
  detail(api: ApiClient, id: string, signal?: AbortSignal) {
    return api.request(`/api/admin/users/${encodeURIComponent(id)}`, userDetailSchema, { signal });
  },
  updatePermissions(api: ApiClient, id: string, permissions: string[]) {
    return api.request(`/api/admin/users/${encodeURIComponent(id)}/permissions`, userDetailSchema, {
      method: 'PATCH',
      body: { permissions },
    });
  },
  updateRole(api: ApiClient, id: string, role: AccountRole) {
    return api.request(`/api/admin/users/${encodeURIComponent(id)}/role`, userDetailSchema, {
      method: 'PATCH',
      body: { role },
    });
  },
  updateStatus(api: ApiClient, id: string, status: AccountStatus) {
    return api.request(`/api/admin/users/${encodeURIComponent(id)}/status`, userDetailSchema, {
      method: 'PATCH',
      body: { status },
    });
  },
};
