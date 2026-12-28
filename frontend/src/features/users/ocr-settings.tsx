import { useState } from 'react';
import { Alert, Button, Paper, PasswordInput, Select, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useAuthSession } from '@/features/auth/auth-provider';
import { getErrorMessage } from '@/lib/api-client';

const path = '/api/admin/ocr';
const queryKey = ['ocr-settings'];
const modelSchema = z.object({ id: z.string(), name: z.string() });
const settingsSchema = z.object({ model: modelSchema.nullable() });
const inspectionSchema = z.object({
  provider: z.literal('OpenRouter'),
  models: z.array(modelSchema),
});

export function OcrSettings() {
  const { api } = useAuthSession();
  const client = useQueryClient();
  const [key, setKey] = useState('');
  const [modelId, setModelId] = useState<string | null>(null);
  const active = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.request(path, settingsSchema, { signal }),
  });
  const inspect = useMutation({
    mutationFn: () =>
      api.request(path, inspectionSchema, { method: 'POST', body: { key: key.trim() } }),
    onSuccess: ({ models }) => {
      setModelId(
        models.find(({ id }) => id === active.data?.model?.id)?.id ?? models[0]?.id ?? null,
      );
    },
  });
  const save = useMutation({
    mutationFn: () =>
      api.request(path, settingsSchema, {
        method: 'PUT',
        body: { key: key.trim(), modelId },
      }),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      void client.invalidateQueries({ queryKey: ['disposal'] });
      void client.invalidateQueries({ queryKey: ['disposal-ocr-quota'] });
      setKey('');
      setModelId(null);
      inspect.reset();
    },
  });
  const busy = inspect.isPending || save.isPending;
  const models = inspect.data?.models ?? [];
  const error = inspect.error ?? save.error;

  return (
    <Paper withBorder radius="lg" p="lg">
      <Stack gap="sm">
        <Text fw={600}>โมเดล AI สำหรับอ่านรูปครุภัณฑ์</Text>
        <Text size="sm">
          {active.isPending
            ? 'กำลังโหลดโมเดลหลัก…'
            : active.isError
              ? getErrorMessage(active.error)
              : active.data?.model
                ? `โมเดลหลัก: ${active.data.model.name}`
                : 'ยังไม่ได้ตั้งค่าโมเดลหลัก'}
        </Text>
        <PasswordInput
          label="API key"
          autoComplete="off"
          value={key}
          disabled={busy}
          onChange={(event) => {
            setKey(event.currentTarget.value);
            setModelId(null);
            inspect.reset();
            save.reset();
          }}
        />
        <Button
          variant="light"
          onClick={() => inspect.mutate()}
          loading={inspect.isPending}
          disabled={busy || !key.trim()}
        >
          ตรวจสอบคีย์
        </Button>
        {inspect.data && <Text size="sm">ผู้ให้บริการ: {inspect.data.provider}</Text>}
        {inspect.data && models.length === 0 && (
          <Alert>ไม่พบโมเดลฟรีที่รองรับรูปภาพสำหรับคีย์นี้</Alert>
        )}
        {models.length > 0 && (
          <>
            <Select
              label="โมเดลฟรีที่รองรับรูปภาพ"
              data={models.map(({ id, name }) => ({ value: id, label: name }))}
              value={modelId}
              onChange={setModelId}
              disabled={busy}
              allowDeselect={false}
              searchable
            />
            <Button
              onClick={() => save.mutate()}
              loading={save.isPending}
              disabled={busy || !modelId}
            >
              ยืนยันใช้เป็นโมเดลหลัก
            </Button>
          </>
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
