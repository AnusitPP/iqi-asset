import { UserManagementService } from './service.js';
export function userManagementController(config) {
  const service = (req) => new UserManagementService(req.authStorage, config);
  return {
    viewPreview: async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      res.json({ records: await service(req).viewPreviewAccounts() });
    },
    list: async (req, res) => res.json({ records: await service(req).list(req.query) }),
    detail: async (req, res) => res.json({ user: await service(req).detail(req.params.id) }),
    role: async (req, res) =>
      res.json({
        user: await service(req).update(req.user, req.params.id, 'role', req.body?.role),
      }),
    permissions: async (req, res) =>
      res.json({
        user: await service(req).update(
          req.user,
          req.params.id,
          'permissions',
          req.body?.permissions,
        ),
      }),
    status: async (req, res) =>
      res.json({
        user: await service(req).update(req.user, req.params.id, 'status', req.body?.status),
      }),
  };
}
