import { useState, type FormEvent } from 'react';
import { EquipmentPhotos, type SelectedPhoto } from '@/features/photos/equipment-photos';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthSession } from '@/features/auth/auth-provider';
import { LOAN_TYPES } from '@shared/features/lending/formConstants.js';
import {
  Alert,
  Checkbox,
  Select,
  Button,
  Group,
  Modal,
  Stack,
  Textarea,
  TextInput,
} from '@mantine/core';
import { getErrorMessage } from '@/lib/api-client';
import { systemService } from '@/services/system.service';

const inputs = [
  ['assetNumber', 'เลขครุภัณฑ์'],
  ['serial', 'S/N'],
  ['name', 'ชื่ออุปกรณ์'],
  ['condition', 'สภาพ'],
  ['location', 'ที่ตั้ง'],
  ['cost', 'ราคาทุน'],
  ['updatedAt', 'วันที่อัปเดตล่าสุด'],
  ['photos', 'รูป (ลิงก์)'],
  ['holder', 'ชื่อผู้ถือครอง'],
] as const;

function bangkokTime() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }).replace(' ', 'T');
}

export function ReportEntryForm({ onSaved }: { onSaved: () => void }) {
  const { api, can } = useAuthSession();
  const client = useQueryClient();
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [addToLoan, setAddToLoan] = useState(false);
  const [category, setCategory] = useState('อื่นๆ');
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || preparing) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      const body = {
        ...Object.fromEntries(inputs.map(([key]) => [key, String(form.get(key) ?? '')])),
        ...(photos.length ? { uploads: photos.map((photo) => photo.preview) } : {}),
        ...(addToLoan ? { addToLoan, category } : {}),
      };
      if (new Blob([JSON.stringify(body)]).size > 4 * 1024 * 1024)
        throw new Error('รูปทั้งหมดมีขนาดใหญ่เกินไป กรุณาเลือกรูปที่เล็กลง');
      await systemService.addAssetReportEntry(api, body);
      if (addToLoan) void client.invalidateQueries({ queryKey: ['loan-catalog'] });
      setOpened(false);
      setResult(addToLoan ? 'เพิ่มลงรายงานและรายการพร้อมยืมแล้ว' : 'เพิ่มรายการลงชีตแล้ว');
      onSaved();
    } catch (error) {
      setError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        variant="default"
        onClick={() => {
          setResult('');
          setError('');
          setPhotos([]);
          setAddToLoan(false);
          setCategory('อื่นๆ');
          setOpened(true);
        }}
      >
        เพิ่มรายการลงชีต
      </Button>
      <span role="status">{result}</span>
      <Modal
        opened={opened}
        onClose={() => {
          if (!saving && !preparing) setOpened(false);
        }}
        size="lg"
        title="เพิ่มรายการครุภัณฑ์"
      >
        <form onSubmit={submit}>
          <Stack>
            {inputs.map(([name, label]) =>
              name === 'photos' ? (
                <Textarea
                  key={name}
                  name={name}
                  label={label}
                  disabled={photos.length > 0}
                  description={
                    photos.length
                      ? 'เมื่อบันทึก ระบบจะใช้ลิงก์จากไฟล์ที่เลือกแทนลิงก์ที่กรอกไว้'
                      : 'วางหนึ่งลิงก์ต่อบรรทัด หรือเว้นว่างเมื่อแนบรูป'
                  }
                  maxLength={4000}
                />
              ) : (
                <TextInput
                  key={name}
                  name={name}
                  label={label}
                  maxLength={300}
                  required={name === 'assetNumber' || name === 'name' || name === 'updatedAt'}
                  type={
                    name === 'updatedAt' ? 'datetime-local' : name === 'cost' ? 'number' : 'text'
                  }
                  defaultValue={name === 'updatedAt' ? bangkokTime() : undefined}
                  step={name === 'updatedAt' ? '1' : name === 'cost' ? '0.01' : undefined}
                  min={name === 'cost' ? 0 : undefined}
                />
              ),
            )}
            {can('ASSET_EDIT') && (
              <>
                <Checkbox
                  label="เพิ่มเข้ารายการยืม"
                  description="แสดงอุปกรณ์นี้ในรายการพร้อมยืมด้วย"
                  checked={addToLoan}
                  disabled={saving}
                  onChange={(e) => setAddToLoan(e.currentTarget.checked)}
                />
                {addToLoan && (
                  <Select
                    label="หมวดหมู่"
                    data={LOAN_TYPES}
                    value={category}
                    onChange={(value) => setCategory(value || 'อื่นๆ')}
                    allowDeselect={false}
                    required
                    disabled={saving}
                  />
                )}
                <Alert>
                  <span role="status">
                    {photos.length
                      ? `เมื่อบันทึก ระบบจะใส่ลิงก์ Google Drive ให้ครบ ${photos.length} รูปโดยอัตโนมัติ`
                      : 'แนบรูปได้โดยไม่ต้องกรอกลิงก์'}
                  </span>{' '}
                  ระบบจะสร้างหรือใช้โฟลเดอร์ตามเลขครุภัณฑ์ใน Google Drive
                </Alert>
                <EquipmentPhotos
                  api={api}
                  photos={photos}
                  setPhotos={setPhotos}
                  preparing={preparing}
                  setPreparing={setPreparing}
                  saving={saving}
                  setPreviewError={(err) => setError(err?.message ?? '')}
                />
              </>
            )}
            {error && (
              <Alert color="red" role="alert">
                {error}
              </Alert>
            )}
            <Group justify="end">
              <Button type="submit" disabled={preparing} loading={saving}>
                บันทึกลงชีต
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
