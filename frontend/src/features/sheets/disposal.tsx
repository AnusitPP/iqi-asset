import {
  Alert,
  Button,
  Group,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  FileButton,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { get } from 'idb-keyval';
import { useMediaQuery } from '@mantine/hooks';
import { z } from 'zod';
import { getErrorMessage } from '@/lib/api-client';
import { bangkokIsoDate } from '@shared/core/extensions/dates.js';
import { useAuthSession } from '../auth/auth-provider';
import { systemService } from '@/services/system.service';
import { ReportPreview } from './report-preview';
import { preparePhotoForUpload, validatePhotoUploadSelection } from '../photos/photo-utils';
import { assetKey, fields, labels, reportHeaders, reportRow, type Entry } from './disposal-report';

function evidenceData(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
const optional = ['code', 'serial', 'brand', 'model'];
const disposalPath = '/api/sheets/disposal';
const entrySchema = z.object({
  ...(Object.fromEntries(fields.map((field) => [field, z.string()])) as Record<
    (typeof fields)[number],
    z.ZodString
  >),
  id: z.string(),
  revision: z.string(),
  photos: z.array(z.string().regex(/^\/api\/sheets\/disposal\/photo\/[\w-]+$/)),
});
export function Disposal() {
  const { user, api, can } = useAuthSession();
  const mobile = useMediaQuery('(max-width: 48em)');
  const legacy = useQuery({
    queryKey: ['local-disposal', user?.id],
    queryFn: async () => (await get<Entry[]>('disposal:' + user?.id)) ?? [],
    enabled: !!user?.id,
  });
  const list = useQuery({
    queryKey: ['disposal', user?.id],
    queryFn: async ({ signal }) =>
      api.request(
        disposalPath,
        z.object({ entries: z.array(entrySchema), canReadNumber: z.boolean().optional() }),
        { signal },
      ),
    enabled: !!user?.id,
  });
  const registry = useQuery({
    queryKey: ['asset-report-preview'],
    queryFn: ({ signal }) => systemService.fetchAssetReport(api, signal),
  });
  const [headers = [], ...rows] = registry.data?.rows ?? [];
  const items = list.data?.entries ?? [];
  const [draft, setDraft] = useState<Entry>();
  const [original, setOriginal] = useState<Entry>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<number>();
  const [readNote, setReadNote] = useState('');
  const [error, setError] = useState('');
  const number = assetKey(draft?.number ?? '');
  const matches = number
    ? rows.filter((row) => assetKey(row[headers.indexOf('เลขครุภัณฑ์')] ?? '') === number)
    : [];
  const duplicate = items.some(
    (item) => item.number !== original?.number && assetKey(item.number) === number,
  );
  const visible = items.filter((item) =>
    fields.some((k) => assetKey(item[k]).includes(assetKey(query))),
  );
  function open(item?: Entry, local = false) {
    setError('');
    setOriginal(local ? undefined : item);
    setReadNote('');
    setDraft(
      item ?? {
        number: '',
        code: '',
        name: '',
        serial: '',
        brand: '',
        model: '',
        location: 'IQI',
        condition: 'ชำรุด',
        date: bangkokIsoDate(),
        inspector: user?.name ?? '',
        photos: [],
      },
    );
  }
  async function save(previous?: Entry, next?: Entry, again = false) {
    if (!user?.id || busy) return;
    setBusy(true);
    setError('');
    try {
      if (next) {
        next = {
          ...next,
          photos: await Promise.all(
            next.photos.map(async (photo) => {
              if (!photo.startsWith('data:') || photo.length <= 470000) return photo;
              const file = new File([await (await fetch(photo)).blob()], 'photo.jpg', {
                type: 'image/jpeg',
              });
              const blob = await preparePhotoForUpload(file, 350000);
              return evidenceData(blob);
            }),
          ),
        };
      }
      await api.request(disposalPath, z.object({ ok: z.literal(true) }), {
        method: 'POST',
        body: {
          previous: previous && { id: previous.id, revision: previous.revision },
          entry: next,
        },
      });
      await list.refetch();
      if (again) open();
      else setDraft(undefined);
    } catch (error) {
      setError(getErrorMessage(error));
      await list.refetch();
    } finally {
      setBusy(false);
    }
  }
  const costs = new Map(
    rows.map((row) => [
      assetKey(row[headers.indexOf('เลขครุภัณฑ์')] ?? ''),
      row[headers.indexOf('ราคาทุน')] ?? '',
    ]),
  );
  const reportRows = [
    reportHeaders,
    ...visible.map((item) => reportRow(item, costs.get(assetKey(item.number)))),
  ];
  async function addPhotos(files: File[]) {
    if (!draft || !files.length || busy) return;
    setBusy(true);
    setError('');
    try {
      validatePhotoUploadSelection(files, 6 - draft.photos.length);
      const photos = [...draft.photos];
      for (const file of files)
        photos.push(await evidenceData(await preparePhotoForUpload(file, 350000)));
      setDraft({ ...draft, photos });
    } catch (error) {
      setError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function readNumber(photo: string, index: number) {
    if (busy || !draft) return;
    const previousNumber = draft.number;
    setBusy(true);
    setReading(index);
    setReadNote('');
    setError('');
    try {
      if (!photo.startsWith('data:')) {
        const response = await fetch(photo, {
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error('โหลดรูปหลักฐานไม่ได้');
        photo = await evidenceData(await response.blob());
      }
      const { number } = await api.request(
        disposalPath + '/read-number',
        z.object({ number: z.string() }),
        {
          method: 'POST',
          body: { photo },
          signal: AbortSignal.timeout(26000),
        },
      );
      if (!number) {
        setReadNote('Gemini อ่านเลขครุภัณฑ์จากรูปนี้ไม่ชัด กรุณากรอกเอง');
        return;
      }
      setDraft((current) =>
        current && current.number === previousNumber ? { ...current, number } : current,
      );
      setReadNote('Gemini อ่านได้ ' + number + ' กรุณาตรวจเลขกับป้ายก่อนบันทึก');
    } catch (error) {
      setError(getErrorMessage(error));
    } finally {
      setReading(undefined);
      setBusy(false);
    }
  }
  const warning = error && (
    <Alert color="red" role="alert">
      {error}
    </Alert>
  );
  return (
    <Paper withBorder p="md" mb="md">
      <Stack>
        <Text size="sm">
          รายการบันทึกใน Google Sheets และรูปหลักฐานเก็บใน Drive เปิดดูข้ามเครื่องได้
        </Text>
        {list.error && (
          <Alert color="red" title="โหลดรายการเสนอจำหน่ายไม่สำเร็จ" role="alert">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{getErrorMessage(list.error)}</Text>
              <Button variant="light" loading={list.isFetching} onClick={() => void list.refetch()}>
                ลองโหลดอีกครั้ง
              </Button>
            </Stack>
          </Alert>
        )}
        {!draft && warning}
        <Group>
          {can('SHEETS_ADD') && (
            <Button
              size="md"
              fullWidth={mobile}
              onClick={() => open()}
              disabled={busy || !list.isSuccess}
            >
              เพิ่มรายการเสนอจำหน่าย
            </Button>
          )}
        </Group>
        {can('SHEETS_ADD') &&
          legacy.data
            ?.filter(
              (item) => !items.some((shared) => assetKey(shared.number) === assetKey(item.number)),
            )
            .map((item) => (
              <Button
                key={item.number}
                variant="default"
                disabled={busy || !list.isSuccess}
                onClick={() => open(item, true)}
              >
                เปิดรายการจากเครื่องนี้เพื่อบันทึก {item.number}
              </Button>
            ))}
        <TextInput
          label="ค้นหารายการเสนอจำหน่าย"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        {list.isSuccess && (
          <ReportPreview
            sourceRows={reportRows}
            rowActions={(index) => {
              const item = visible[index];
              if (!item) return null;
              return (
                <Stack gap={4} mt={4} align="flex-start">
                  <Group gap={4}>
                    {can('SHEETS_ADD') && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        disabled={busy}
                        onClick={() => open(item)}
                      >
                        แก้ไข
                      </Button>
                    )}
                    {can('SHEETS_TRASH') && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="red"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              'ลบรายการเสนอจำหน่าย ' + item.number + ' จากรายการส่วนกลาง?',
                            )
                          )
                            void save(item);
                        }}
                      >
                        ลบ
                      </Button>
                    )}
                  </Group>
                </Stack>
              );
            }}
          />
        )}
        <Modal
          fullScreen={mobile}
          opened={!!draft}
          title="ตรวจสอบรายการเสนอจำหน่าย"
          onClose={() => {
            if (!busy) setDraft(undefined);
          }}
          size="lg"
          closeOnEscape={!busy}
          closeOnClickOutside={false}
          withCloseButton={!busy}
        >
          {draft && (
            <Stack>
              <TextInput
                required
                label={labels.number}
                value={draft.number}
                onChange={(e) => setDraft({ ...draft, number: e.currentTarget.value })}
              />
              {duplicate && <Alert color="red">มีเลขครุภัณฑ์นี้ในรายการเสนอจำหน่ายแล้ว</Alert>}
              {number && (
                <Alert color={matches.length === 1 ? 'blue' : 'orange'}>
                  {registry.isPending
                    ? 'กำลังตรวจทะเบียน'
                    : registry.error
                      ? 'ตรวจทะเบียนไม่ได้ในขณะนี้ คุณยังกรอกข้อมูลและบันทึกรายการเสนอจำหน่ายได้'
                      : matches.length
                        ? 'พบในทะเบียน ' + matches.length + ' รายการ'
                        : 'พบเลขใหม่นอกทะเบียน กรอกข้อมูลด้านล่างเพื่อบันทึกเป็นรายการเสนอจำหน่าย'}
                  {matches.map((row, i) => {
                    const name = row[headers.indexOf('ชื่ออุปกรณ์')] ?? '',
                      location = row[headers.indexOf('ที่ตั้ง')] ?? '',
                      serial = row[headers.indexOf('S/N')] ?? '';
                    return (
                      <Stack key={i} gap="xs">
                        <Text>
                          {name} · {location} · {serial}
                        </Text>
                        <Button
                          variant="light"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              name: name || draft.name,
                              location: location || draft.location,
                              serial: serial || draft.serial,
                            })
                          }
                        >
                          ใช้ข้อมูลทะเบียน
                        </Button>
                      </Stack>
                    );
                  })}
                </Alert>
              )}
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                {fields.slice(1).map((field) => (
                  <TextInput
                    key={field}
                    label={labels[field]}
                    required={!optional.includes(field)}
                    value={draft[field]}
                    maxLength={150}
                    type={field === 'date' ? 'date' : 'text'}
                    onChange={(e) => setDraft({ ...draft, [field]: e.currentTarget.value })}
                  />
                ))}
              </SimpleGrid>
              <Group>
                <FileButton
                  accept="image/*"
                  capture="environment"
                  onChange={(file) => addPhotos(file ? [file] : [])}
                >
                  {(props) => (
                    <Button {...props} variant="light" disabled={busy || draft.photos.length >= 6}>
                      ถ่ายรูปหลักฐาน
                    </Button>
                  )}
                </FileButton>
                <FileButton accept="image/*" multiple onChange={addPhotos}>
                  {(props) => (
                    <Button
                      {...props}
                      variant="default"
                      disabled={busy || draft.photos.length >= 6}
                    >
                      แนบรูป ({draft.photos.length}/6)
                    </Button>
                  )}
                </FileButton>
              </Group>
              {draft.photos.map((photo, index) => (
                <Group key={index}>
                  {/* Local and authenticated Drive evidence URLs can both be previewed. */}
                  <img
                    src={photo}
                    alt={'รูปหลักฐาน ' + (index + 1)}
                    width={80}
                    height={64}
                    style={{ objectFit: 'contain' }}
                  />
                  {list.data?.canReadNumber && (
                    <Button
                      size="compact-sm"
                      variant="light"
                      disabled={busy}
                      loading={reading === index}
                      onClick={() => void readNumber(photo, index)}
                    >
                      อ่านเลขด้วย Gemini
                    </Button>
                  )}
                  <Button
                    color="red"
                    variant="subtle"
                    disabled={busy}
                    onClick={() =>
                      setDraft({ ...draft, photos: draft.photos.filter((_, i) => i !== index) })
                    }
                  >
                    ลบรูป {index + 1}
                  </Button>
                </Group>
              ))}
              {list.data?.canReadNumber && draft.photos.length > 0 && (
                <Text size="sm" c="dimmed">
                  เมื่อกดอ่านเลข รูปที่เลือกจะถูกส่งไปประมวลผลที่ Google
                </Text>
              )}
              {readNote && (
                <Text role="status" size="sm">
                  {readNote}
                </Text>
              )}
              {warning}
              <Text size="sm">กรอกช่องที่มี * ให้ครบก่อนยืนยัน</Text>
              <Group>
                {[false, true].map((again) => (
                  <Button
                    key={String(again)}
                    variant={again ? 'light' : 'filled'}
                    disabled={
                      busy ||
                      duplicate ||
                      !number ||
                      fields.some(
                        (k) => (!optional.includes(k) && !draft[k].trim()) || draft[k].length > 150,
                      )
                    }
                    onClick={() =>
                      void save(original, { ...draft, number: draft.number.trim() }, again)
                    }
                  >
                    {again ? 'บันทึกและเพิ่มถัดไป' : 'ยืนยันบันทึก'}
                  </Button>
                ))}
              </Group>
            </Stack>
          )}
        </Modal>
      </Stack>
    </Paper>
  );
}
