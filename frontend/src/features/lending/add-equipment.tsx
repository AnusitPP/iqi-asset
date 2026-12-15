'use client';
import { useState } from 'react';
import { Button, Group, Modal, Stack, Text, TextInput, Select } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthSession } from '@/features/auth/auth-provider';
import { ErrorPopup } from '@/components/core/error-popup';
import { catalogSchema } from '@/types/lending';
import { LOAN_TYPES } from '@shared/features/lending/formConstants.js';

import { EquipmentPhotos, type SelectedPhoto } from '@/features/photos/equipment-photos';
export function AddEquipment({ disabled }: { disabled: boolean }) {
  const { api, user } = useAuthSession();
  const client = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [asset, setAsset] = useState('');
  const [serial, setSerial] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('อื่นๆ');
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      const body = {
        asset: asset.trim(),
        serial: serial.trim(),
        name: name.trim(),
        category,
        ...(photos.length ? { photos: photos.map((photo) => photo.preview) } : {}),
      };
      if (new Blob([JSON.stringify(body)]).size > 4 * 1024 * 1024)
        throw new Error('รูปทั้งหมดมีขนาดใหญ่เกินไป กรุณาเลือกรูปที่เล็กลง');
      await api.request('/api/loan-catalog', catalogSchema.shape.records.element, {
        method: 'POST',
        body,
      });
      await client.invalidateQueries({ queryKey: ['loan-catalog'] });
    },
    onSuccess: close,
  });
  function close() {
    setOpened(false);
    setAsset('');
    setSerial('');
    setName('');
    setCategory('อื่นๆ');
    setPhotos([]);
    setPreviewError(null);
    mutation.reset();
  }
  const busy = preparing || mutation.isPending;
  if (!user || !['ADMIN', 'SUPER_ADMIN'].includes(user.role)) return null;
  return (
    <>
      <Button type="button" disabled={disabled} onClick={() => setOpened(true)}>
        เพิ่มครุภัณฑ์
      </Button>
      <Modal
        opened={opened}
        onClose={close}
        title="เพิ่มครุภัณฑ์พร้อมยืม"
        size="lg"
        closeOnClickOutside={!busy}
        closeOnEscape={!busy}
        withCloseButton={!busy}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate();
          }}
        >
          <Stack>
            <Text size="sm" c="dimmed">
              บันทึกรายการพร้อมรูปที่เลือกทั้งหมดเมื่ออัปโหลดสำเร็จครบ หากรูปไม่ครบจะไม่เพิ่มรายการ
            </Text>
            <TextInput
              label="เลขครุภัณฑ์"
              required
              maxLength={200}
              value={asset}
              disabled={busy}
              onChange={(event) => setAsset(event.currentTarget.value)}
            />
            <TextInput
              label="S/N"
              maxLength={200}
              value={serial}
              disabled={busy}
              onChange={(event) => setSerial(event.currentTarget.value)}
            />
            <TextInput
              label="ชื่ออุปกรณ์"
              required
              maxLength={200}
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            <Select
              label="หมวดหมู่"
              data={LOAN_TYPES}
              value={category}
              onChange={(value) => setCategory(value || 'อื่นๆ')}
              allowDeselect={false}
              required
              disabled={busy}
            />
            <EquipmentPhotos
              api={api}
              photos={photos}
              setPhotos={setPhotos}
              preparing={preparing}
              setPreparing={setPreparing}
              saving={mutation.isPending}
              setPreviewError={setPreviewError}
            />{' '}
            <ErrorPopup
              error={previewError || mutation.error}
              onRefresh={async () => {
                await client.invalidateQueries({ queryKey: ['loan-catalog'] });
                mutation.reset();
                setPreviewError(null);
              }}
            />
            <Group justify="flex-end">
              <Button type="button" variant="default" disabled={busy} onClick={close}>
                ปิด
              </Button>
              <Button
                type="submit"
                loading={mutation.isPending}
                disabled={preparing || !asset.trim() || !name.trim()}
              >
                บันทึกครุภัณฑ์
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
