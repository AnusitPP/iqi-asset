import { useState, type Dispatch, type SetStateAction } from 'react';
import {
  Button,
  Group,
  Stack,
  Text,
  FileButton,
  Image,
  Paper,
  SimpleGrid,
  Box,
  Badge,
  Progress,
} from '@mantine/core';
import { ImagePlus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { preparePhotoForUpload, validatePhotoUploadSelection } from '@/features/photos/photo-utils';
import { photosService } from '@/services/photos.service';
import { PhotoDropzone } from '@/features/photos/photo-dropzone';
import { getErrorMessage } from '@/lib/api-client';
import type { ApiClient } from '@/lib/api-client';
export type SelectedPhoto = { file: File; preview: string };

export function EquipmentPhotos({
  api,
  photos,
  setPhotos,
  preparing,
  setPreparing,
  saving,
  setPreviewError,
}: {
  api: ApiClient;
  photos: SelectedPhoto[];
  setPhotos: Dispatch<SetStateAction<SelectedPhoto[]>>;
  preparing: boolean;
  setPreparing: (value: boolean) => void;
  saving: boolean;
  setPreviewError: (error: Error | null) => void;
}) {
  const [photoError, setPhotoError] = useState('');
  const busy = preparing || saving;
  const accept = 'image/*,.heic,.heif';
  async function selectPhotos(files: File[], replace?: number) {
    if (!files.length || preparing || saving) return;

    setPhotoError('');
    setPreviewError(null);
    try {
      validatePhotoUploadSelection(files, replace === undefined ? 3 - photos.length : 1);
    } catch (error) {
      setPhotoError(getErrorMessage(error));
      return;
    }
    try {
      setPreparing(true);
      const { maxUploadBytes } = await photosService.fetchUploadLimits(api);
      const selected: SelectedPhoto[] = [];
      for (const file of files) {
        const binary = await preparePhotoForUpload(file, Math.min(maxUploadBytes, 900 * 1024));
        const { preview } = await api.request(
          '/api/loan-catalog/preview',
          z.object({ preview: z.string().startsWith('data:image/jpeg;base64,') }),
          { method: 'POST', binary },
        );
        selected.push({ file, preview });
      }
      setPhotos((current) =>
        replace === undefined
          ? [...current, ...selected]
          : current.map((entry, index) => (index === replace ? (selected[0] ?? entry) : entry)),
      );
    } catch {
      setPreviewError(new Error('อัปโหลดไม่สำเร็จ กรุณาลองใหม่'));
    } finally {
      setPreparing(false);
    }
  }
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Text fw={600}>รูปอุปกรณ์</Text>
          <Badge variant="light">{photos.length}/3 รูป</Badge>
        </Group>
        <Text size="xs" c="dimmed">
          เลือกได้สูงสุด 3 รูป เว็บจะแปลงและย่อรูปให้อัตโนมัติก่อนอัปโหลด
        </Text>
        <PhotoDropzone
          onSelect={(files) => void selectPhotos(files)}
          disabled={busy || photos.length === 3}
          label="เลือกรูปอุปกรณ์"
          inputLabel="เลือกรูปอุปกรณ์"
        />
        <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="sm">
          {[0, 1, 2].map((index) => {
            const photo = photos[index];
            return (
              <Paper key={index} withBorder radius="md" p="xs">
                <Stack gap="xs">
                  <Box
                    h={135}
                    bg="var(--mantine-color-gray-0)"
                    style={{
                      borderRadius: 8,
                      overflow: 'hidden',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {photo ? (
                      <Image
                        src={photo.preview}
                        alt={`ภาพตัวอย่างรูปที่ ${index + 1}`}
                        h={135}
                        fit="contain"
                      />
                    ) : (
                      <ImagePlus size={32} color="var(--mantine-color-gray-5)" aria-hidden="true" />
                    )}
                  </Box>
                  {photo && (
                    <Button
                      type="button"
                      size="xs"
                      variant={index === 0 ? 'filled' : 'light'}
                      aria-label={`ตั้งรูปที่ ${index + 1} เป็นรูปแรก`}
                      aria-pressed={index === 0}
                      disabled={busy || index === 0}
                      onClick={() =>
                        setPhotos((current) => [
                          photo,
                          ...current.filter((entry) => entry !== photo),
                        ])
                      }
                    >
                      {index === 0 ? 'รูปแรก' : 'ตั้งเป็นรูปแรก'}
                    </Button>
                  )}
                  <Text size="xs" c="dimmed" truncate title={photo?.file.name}>
                    {photo?.file.name || `รูปที่ ${index + 1}`}
                  </Text>
                  <FileButton
                    accept={accept}
                    inputProps={{
                      onClick: (event) => {
                        event.currentTarget.value = '';
                      },
                    }}
                    onChange={(file) =>
                      file && void selectPhotos([file], photo ? index : undefined)
                    }
                  >
                    {(props) => (
                      <Button
                        {...props}
                        type="button"
                        size="xs"
                        variant="default"
                        disabled={busy || (!photo && index !== photos.length)}
                        aria-label={`${photo ? 'เปลี่ยน' : 'เลือก'}รูปที่ ${index + 1}`}
                      >
                        {photo ? 'เปลี่ยนรูป' : 'เลือกรูป'}
                      </Button>
                    )}
                  </FileButton>
                  {photo && (
                    <Button
                      type="button"
                      size="xs"
                      color="red"
                      variant="subtle"
                      leftSection={<Trash2 size={13} />}
                      disabled={busy}
                      aria-label={`ลบรูปที่ ${index + 1}`}
                      onClick={() =>
                        setPhotos((current) => current.filter((_, position) => position !== index))
                      }
                    >
                      ลบรูป
                    </Button>
                  )}
                </Stack>
              </Paper>
            );
          })}
        </SimpleGrid>
        {photoError && (
          <Text role="alert" c="red" size="sm">
            {photoError}
          </Text>
        )}
        {preparing && (
          <Text size="xs" role="status">
            กำลังเตรียมภาพตัวอย่าง…
          </Text>
        )}
        {saving && photos.length > 0 && (
          <>
            <Progress value={100} animated aria-label="ความคืบหน้าการอัปโหลดรูป" />
            <Text size="xs" role="status">
              กำลังบันทึกรายการพร้อมรูปทั้งหมด {photos.length} รูป…
            </Text>
          </>
        )}
      </Stack>
    </Paper>
  );
}
