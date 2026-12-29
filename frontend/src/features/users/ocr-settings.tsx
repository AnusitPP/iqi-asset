import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Paper, PasswordInput, Select, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useAuthSession } from '@/features/auth/auth-provider';
import { getErrorMessage } from '@/lib/api-client';

const path = '/api/admin/ocr';
const queryKey = ['ocr-settings'];
const modelSchema = z.object({ id: z.string(), name: z.string() });
const settingsSchema = z.object({
  model: modelSchema.nullable(),
  provider: z.string().nullable(),
  keySuffix: z.string().max(4).nullable(),
});
const providers = ['OpenRouter', 'Gemini', 'OpenAI'];
const inspectionSchema = z.object({
  provider: z.enum(['OpenRouter', 'Gemini', 'OpenAI']).nullable(),
  canActivate: z.boolean(),
  confirmableModelId: z.string().optional(),
  models: z.array(modelSchema),
});

export function OcrSettings() {
  const { api } = useAuthSession();
  const client = useQueryClient();
  const [key, setKey] = useState('');
  const [provider, setProvider] = useState<string | null>(null);
  const [needsProvider, setNeedsProvider] = useState(false);
  const [confirmGeminiFreeTier, setConfirmGeminiFreeTier] = useState(false);
  const [modelId, setModelId] = useState<string | null>(null);
  const active = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.request(path, settingsSchema, { signal }),
  });
  const inspect = useMutation({
    mutationFn: (useSavedKey: boolean) =>
      api.request(path, inspectionSchema, {
        method: 'POST',
        body: useSavedKey ? { useSavedKey } : { key: key.trim(), provider },
      }),
    onSuccess: ({ models, provider: checkedProvider, confirmableModelId }) => {
      setConfirmGeminiFreeTier(false);
      setNeedsProvider(checkedProvider === null);
      setModelId(
        confirmableModelId ??
          models.find(({ id }) => id === active.data?.model?.id)?.id ??
          models[0]?.id ??
          null,
      );
    },
  });
  const save = useMutation({
    mutationFn: () =>
      api.request(path, settingsSchema, {
        method: 'PUT',
        body: inspect.variables
          ? { useSavedKey: true, modelId, ...(confirmGeminiFreeTier && { confirmGeminiFreeTier }) }
          : { key: key.trim(), modelId, provider: inspect.data?.provider, confirmGeminiFreeTier },
      }),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      void client.invalidateQueries({ queryKey: ['disposal'] });
      void client.invalidateQueries({ queryKey: ['disposal-ocr-quota'] });
      setKey('');
      setProvider(null);
      setNeedsProvider(false);
      setModelId(null);
      setConfirmGeminiFreeTier(false);
      inspect.reset();
    },
  });
  const busy = inspect.isPending || save.isPending;
  const confirmableModelId = inspect.data?.confirmableModelId;
  const models = (inspect.data?.models ?? []).filter(
    ({ id }) => !confirmableModelId || id === confirmableModelId,
  );
  const canSave =
    inspect.data?.canActivate ||
    (Boolean(confirmableModelId) && modelId === confirmableModelId && confirmGeminiFreeTier);
  const error = inspect.error ?? save.error;
  useEffect(() => {
    if (window.location.hash === '#ocr-settings')
      document.getElementById('ocr-settings')?.scrollIntoView();
  }, []);

  return (
    <Paper id="ocr-settings" withBorder radius="lg" p="lg">
      <Stack gap="sm">
        <Text fw={600}>โมเดล AI สำหรับอ่านรูปครุภัณฑ์</Text>
        <Paper withBorder p="sm" radius="md" component="section" aria-label="API ที่ใช้อยู่">
          <Stack gap={4}>
            <Text fw={600} size="sm">
              API ที่ใช้อยู่
            </Text>
            {active.isPending ? (
              <Text size="sm">กำลังโหลดโมเดลหลัก…</Text>
            ) : active.isError ? (
              <Text size="sm">{getErrorMessage(active.error)}</Text>
            ) : active.data?.model ? (
              <>
                <Text size="sm">ผู้ให้บริการที่ใช้อยู่: {active.data.provider}</Text>
                <Text size="sm">โมเดลหลัก: {active.data.model.name}</Text>
                {active.data.keySuffix && (
                  <Text size="sm">API key: ••••{active.data.keySuffix}</Text>
                )}
              </>
            ) : (
              <Text size="sm">ยังไม่ได้ตั้งค่าโมเดลหลัก</Text>
            )}
          </Stack>
        </Paper>
        {active.data?.model && (
          <Button
            variant="light"
            onClick={() => {
              save.reset();
              inspect.mutate(true);
            }}
            loading={inspect.isPending && inspect.variables}
            disabled={busy || Boolean(key.trim())}
          >
            เลือกโมเดลจากคีย์ที่บันทึกไว้
          </Button>
        )}
        <PasswordInput
          label="API key"
          autoComplete="off"
          value={key}
          disabled={busy}
          onChange={(event) => {
            setKey(event.currentTarget.value);
            setProvider(null);
            setNeedsProvider(false);
            setModelId(null);
            setConfirmGeminiFreeTier(false);
            inspect.reset();
            save.reset();
          }}
        />
        {needsProvider && (
          <Select
            label="เลือกผู้ให้บริการ"
            data={providers}
            value={provider}
            onChange={setProvider}
            disabled={busy}
          />
        )}
        <Button
          variant="light"
          onClick={() => inspect.mutate(false)}
          loading={inspect.isPending && !inspect.variables}
          disabled={busy || !key.trim() || (needsProvider && !provider)}
        >
          ตรวจสอบคีย์
        </Button>
        {inspect.data?.provider && <Text size="sm">ผู้ให้บริการ: {inspect.data.provider}</Text>}
        {inspect.data?.provider === 'OpenRouter' && models.length === 0 && (
          <Alert>ไม่พบโมเดลฟรีที่รองรับรูปภาพสำหรับคีย์นี้</Alert>
        )}
        {models.length > 0 && (
          <>
            <Select
              label={
                inspect.data?.canActivate
                  ? 'โมเดลฟรีที่รองรับรูปภาพ'
                  : confirmableModelId
                    ? 'โมเดล Gemini สำหรับอ่านรูป'
                    : 'โมเดลที่ API แสดงสำหรับคีย์นี้'
              }
              data={models.map(({ id, name }) => ({ value: id, label: name }))}
              value={modelId}
              onChange={setModelId}
              disabled={busy}
              allowDeselect={false}
              searchable
            />
            {confirmableModelId && (
              <Checkbox
                label="ยืนยันว่าโปรเจกต์ Gemini ของคีย์นี้เป็น Free Tier และไม่ได้เปิด Billing"
                description="Smart Scan จำกัด 300 คำขอต่อวันและจะหยุดเมื่อครบ หากเปิด Billing ให้เปลี่ยนโมเดลก่อนใช้งานต่อ"
                checked={confirmGeminiFreeTier}
                onChange={(event) => setConfirmGeminiFreeTier(event.currentTarget.checked)}
                disabled={busy}
              />
            )}
            {(inspect.data?.canActivate || confirmableModelId) && (
              <Button
                onClick={() => save.mutate()}
                loading={save.isPending}
                disabled={busy || !modelId || !canSave}
              >
                ยืนยันใช้เป็นโมเดลหลัก
              </Button>
            )}
          </>
        )}
        {inspect.data?.provider &&
          inspect.data.provider !== 'OpenRouter' &&
          !confirmableModelId && (
            <Alert>
              ตรวจคีย์ผ่าน แต่ API ไม่ยืนยันว่าคีย์นี้ใช้โมเดลได้โดยไม่มีค่าใช้จ่าย
              จึงยังตั้งเป็นโมเดลหลักไม่ได้
            </Alert>
          )}
        {error && (
          <Alert color="red" role="alert">
            {getErrorMessage(error)}
          </Alert>
        )}
        {save.isSuccess && <Text role="status">บันทึกโมเดลหลักแล้ว</Text>}
      </Stack>
    </Paper>
  );
}
