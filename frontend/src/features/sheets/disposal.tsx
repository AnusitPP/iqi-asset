import {
  ActionIcon,
  Alert,
  Autocomplete,
  NativeSelect,
  Button,
  Checkbox,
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
import { useEffect, useRef, useState } from 'react';
import { get } from 'idb-keyval';
import { Camera } from 'lucide-react';
import { useMediaQuery } from '@mantine/hooks';
import { z } from 'zod';
import { ApiError, getErrorMessage } from '@/lib/api-client';
import { bangkokIsoDate } from '@shared/core/extensions/dates.js';
import { useAuthSession } from '../auth/auth-provider';
import { systemService } from '@/services/system.service';
import { ReportPreview } from './report-preview';
import { DisposalCamera } from './disposal-camera';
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
const labelFields = z.enum(['number', 'code', 'name', 'serial', 'brand', 'model']);
const labelChoices = labelFields.options.map((value) => ({ value, label: labels[value] }));
const suggestionSchema = z.object({ field: labelFields, text: z.string().min(1).max(150) });
type Suggestion = z.infer<typeof suggestionSchema>;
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
        z.object({ entries: z.array(entrySchema), canReadLabel: z.boolean().optional() }),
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
  const knownNames = [...new Set(items.map((item) => item.name.trim()).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'th'),
  );

  const [draft, setDraft] = useState<Entry>();
  const [original, setOriginal] = useState<Entry>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [excludedPhotos, setExcludedPhotos] = useState<number[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream>();
  const [cameraError, setCameraError] = useState('');
  const camera = useRef<{ stream?: MediaStream } | null>(null);
  useEffect(
    () => () => {
      camera.current?.stream?.getTracks().forEach((track) => track.stop());
      camera.current = null;
    },
    [],
  );
  const [numberUnspecified, setNumberUnspecified] = useState(false);
  const resetGallery = useRef<() => void>(null);
  const selectedPhotos = draft?.photos.filter((_, index) => !excludedPhotos.includes(index)) ?? [];
  const [readNote, setReadNote] = useState('');
  const [suggestions, setSuggestions] = useState<
    (Suggestion & { target: Suggestion['field']; applied?: boolean })[]
  >([]);
  const [readingLimited, setReadingLimited] = useState(false);
  const [error, setError] = useState('');
  const number = numberUnspecified ? '' : assetKey(draft?.number ?? '');
  const matches = number
    ? rows.filter((row) => assetKey(row[headers.indexOf('เลขครุภัณฑ์')] ?? '') === number)
    : [];
  const duplicate =
    Boolean(number) &&
    items.some(
      (item) => (!original || item.id !== original.id) && assetKey(item.number) === number,
    );
  const visible = items.filter((item) =>
    fields.some((k) => assetKey(item[k]).includes(assetKey(query))),
  );
  function closeCamera() {
    camera.current?.stream?.getTracks().forEach((track) => track.stop());
    camera.current = null;
    setCameraOpen(false);
    setCameraStream(undefined);
  }
  async function requestCamera() {
    if (camera.current) return;
    const request: { stream?: MediaStream } = {};
    camera.current = request;
    setCameraError('');
    setCameraOpen(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'เปิดกล้องในหน้าเว็บไม่ได้ ลองเปิดลิงก์ Dev โดยตรงใน Safari หรือใช้กล้องของเครื่อง',
        );
        return;
      }
      // Request access from the tap on the camera icon.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 } },
      });
      if (camera.current !== request) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      request.stream = stream;
      setCameraStream(stream);
    } catch (error) {
      if (camera.current !== request) return;
      const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
      setCameraError(
        name === 'NotAllowedError'
          ? 'เว็บไซต์ยังไม่ได้รับสิทธิ์ใช้กล้อง ใน Safari ให้แตะเมนูข้างแถบที่อยู่ → การตั้งค่าเว็บไซต์ → กล้อง → อนุญาต แล้วกลับมาแตะไอคอนอีกครั้ง'
          : name === 'NotReadableError'
            ? 'เปิดกล้องไม่ได้ ลองปิดแอปอื่นที่กำลังใช้กล้องแล้วลองอีกครั้ง'
            : 'เบราว์เซอร์เปิดกล้องในหน้าเว็บไม่ได้ ลองถ่ายด้วยกล้องของเครื่องหรือแนบรูป',
      );
    }
  }
  function open(item?: Entry, local = false) {
    setError('');
    setOriginal(local ? undefined : item);
    setNumberUnspecified(Boolean(item && !item.number.trim()));
    closeCamera();
    setSuggestions([]);
    setExcludedPhotos([]);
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
  async function save(
    previous?: Entry,
    next?: Entry & { numberUnspecified?: boolean },
    again = false,
  ) {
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
      setDraft((current) => current && { ...current, photos });
    } catch (error) {
      setError(getErrorMessage(error));
    } finally {
      resetGallery.current?.();
      setBusy(false);
    }
  }
  async function readLabel() {
    if (busy || !selectedPhotos.length || readingLimited) return;
    setSuggestions([]);
    setBusy(true);
    setReading(true);
    setReadNote('');
    setError('');
    try {
      const photos = [];
      for (const photo of selectedPhotos) {
        if (photo.startsWith('data:')) photos.push(photo);
        else {
          const response = await fetch(photo, {
            cache: 'no-store',
            signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) throw new Error('โหลดรูปหลักฐานไม่ได้');
          const file = new File([await response.blob()], 'photo.jpg', { type: 'image/jpeg' });
          photos.push(await evidenceData(await preparePhotoForUpload(file, 350000)));
        }
      }
      const { suggestions: result } = await api.request(
        disposalPath + '/read-label',
        z.object({ suggestions: z.array(suggestionSchema).max(6) }),
        { method: 'POST', body: { photos }, signal: AbortSignal.timeout(26000) },
      );
      setSuggestions(result.map((item) => ({ ...item, target: item.field })));
      setReadNote(
        result.length
          ? 'ตรวจข้อความกับป้าย แล้วเลือกช่องที่ต้องการกรอก'
          : 'OpenRouter อ่านข้อมูลจากรูปนี้ไม่ชัด กรุณากรอกเอง',
      );
    } catch (error) {
      if (error instanceof ApiError && [402, 429].includes(error.status)) setReadingLimited(true);
      else setError(getErrorMessage(error));
    } finally {
      setReading(false);
      setBusy(false);
    }
  }
  const cameraButton = (
    <ActionIcon
      size={44}
      variant="light"
      aria-label="เปิดกล้อง"
      title="เปิดกล้อง"
      disabled={busy || !draft || draft.photos.length >= 6}
      onClick={() => void requestCamera()}
    >
      <Camera size={20} aria-hidden="true" />
    </ActionIcon>
  );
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
        <Autocomplete
          label="ค้นหารายการเสนอจำหน่าย"
          value={query}
          onChange={setQuery}
          placeholder="ค้นด้วยชื่ออุปกรณ์ เลขครุภัณฑ์ หรือข้อมูลอื่น"
          data={knownNames}
          limit={8}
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
                              'ลบรายการเสนอจำหน่าย ' +
                                (item.number || item.name) +
                                ' จากรายการส่วนกลาง?',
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
          title={cameraOpen ? 'ถ่ายรูปหลักฐาน' : 'ตรวจสอบรายการเสนอจำหน่าย'}
          styles={
            mobile
              ? {
                  content: { height: '100dvh', display: 'flex', flexDirection: 'column' },
                  body: {
                    minHeight: 0,
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                  },
                }
              : undefined
          }
          onClose={() => {
            if (!busy) {
              if (cameraOpen) closeCamera();
              else setDraft(undefined);
            }
          }}
          size="lg"
          closeOnEscape={!busy}
          closeOnClickOutside={false}
          withCloseButton={!busy}
        >
          {draft &&
            (cameraOpen ? (
              <Stack gap="xs" flex={1} mih={0}>
                <DisposalCamera
                  stream={cameraStream}
                  permissionError={cameraError}
                  count={draft.photos.length}
                  busy={busy}
                  onCapture={(file) => addPhotos([file])}
                  onDone={closeCamera}
                />
                {warning}
              </Stack>
            ) : (
              <Stack flex={1} mih={0}>
                <Stack gap="md" flex={1} mih={0} style={mobile ? { overflowY: 'auto' } : undefined}>
                  <Stack gap="xs">
                    <Text fw={600}>รูปหลักฐาน ({draft.photos.length}/6)</Text>
                    <SimpleGrid cols={mobile ? 1 : 2} spacing="xs">
                      {!mobile && cameraButton}
                      <FileButton
                        resetRef={resetGallery}
                        accept="image/*"
                        multiple
                        onChange={addPhotos}
                      >
                        {(props) => (
                          <Button
                            {...props}
                            size={mobile ? 'md' : 'sm'}
                            variant="default"
                            disabled={busy || draft.photos.length >= 6}
                          >
                            แนบรูปจากเครื่อง
                          </Button>
                        )}
                      </FileButton>
                    </SimpleGrid>
                    <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
                      {draft.photos.map((photo, index) => (
                        <Paper key={index} p="xs" withBorder>
                          <Stack gap="xs">
                            <img
                              src={photo}
                              alt={'รูปหลักฐาน ' + (index + 1)}
                              style={{ width: '100%', height: 112, objectFit: 'contain' }}
                            />
                            {list.data?.canReadLabel && (
                              <Checkbox
                                label={'อ่านรูป ' + (index + 1)}
                                disabled={busy || readingLimited}
                                checked={!excludedPhotos.includes(index)}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setExcludedPhotos((current) =>
                                    checked
                                      ? current.filter((i) => i !== index)
                                      : [...current, index],
                                  );
                                }}
                              />
                            )}
                            <Button
                              color="red"
                              size="xs"
                              variant="subtle"
                              disabled={busy}
                              onClick={() => {
                                setDraft(
                                  (current) =>
                                    current && {
                                      ...current,
                                      photos: current.photos.filter((_, i) => i !== index),
                                    },
                                );
                                setExcludedPhotos((current) =>
                                  current
                                    .filter((i) => i !== index)
                                    .map((i) => (i > index ? i - 1 : i)),
                                );
                              }}
                            >
                              ลบรูป {index + 1}
                            </Button>
                          </Stack>
                        </Paper>
                      ))}
                    </SimpleGrid>
                    {list.data?.canReadLabel && draft.photos.length > 0 && (
                      <>
                        <Button
                          fullWidth={mobile}
                          size={mobile ? 'md' : 'sm'}
                          variant="light"
                          disabled={busy || readingLimited || !selectedPhotos.length}
                          loading={reading}
                          onClick={() => void readLabel()}
                        >
                          อ่านข้อความด้วย OpenRouter ({selectedPhotos.length} รูป)
                        </Button>
                        <Text size="sm" c="dimmed">
                          เลือกเฉพาะรูปของครุภัณฑ์ชิ้นเดียว รูปที่เลือกจะส่งให้ Google
                          อ่านพร้อมกันในคำขอเดียว
                        </Text>
                      </>
                    )}
                  </Stack>
                  {readingLimited && (
                    <Alert color="orange" role="alert" title="OpenRouter ใช้งานไม่ได้ในขณะนี้">
                      โควตาหรือขีดจำกัดการใช้งาน OpenRouter เต็มแล้ว กรุณากรอกข้อมูลเอง
                      ระบบจะไม่เรียกซ้ำหรือเปลี่ยนเป็นแบบเสียเงิน
                    </Alert>
                  )}
                  {suggestions.map((item, index) => (
                    <Paper key={item.field} withBorder p="xs">
                      <Stack gap="xs">
                        <Text size="sm" fw={600}>
                          {labels[item.field]} · {item.text}
                        </Text>
                        <SimpleGrid cols={mobile ? 1 : 2} spacing="xs">
                          <NativeSelect
                            label={'ใส่ข้อความลงช่อง (' + labels[item.field] + ')'}
                            value={item.target}
                            data={labelChoices}
                            onChange={(e) => {
                              const target = labelFields.parse(e.currentTarget.value);
                              setSuggestions((current) =>
                                current.map((entry, i) =>
                                  i === index ? { ...entry, target, applied: false } : entry,
                                ),
                              );
                            }}
                          />
                          <Button
                            variant="light"
                            disabled={item.applied}
                            onClick={() => {
                              if (item.target === 'number') setNumberUnspecified(false);
                              setDraft(
                                (current) => current && { ...current, [item.target]: item.text },
                              );
                              setSuggestions((current) =>
                                current.map((entry, i) =>
                                  i === index ? { ...entry, applied: true } : entry,
                                ),
                              );
                            }}
                          >
                            {item.applied ? 'ใส่แล้ว' : 'ใส่ข้อความ'}
                          </Button>
                        </SimpleGrid>
                      </Stack>
                    </Paper>
                  ))}
                  {readNote && (
                    <Text role="status" size="sm">
                      {readNote}
                    </Text>
                  )}
                  <Checkbox
                    label="ไม่ได้ระบุเลขครุภัณฑ์"
                    checked={numberUnspecified}
                    onChange={(e) => setNumberUnspecified(e.currentTarget.checked)}
                  />
                  <TextInput
                    required={!numberUnspecified}
                    disabled={numberUnspecified}
                    label={labels.number}
                    value={numberUnspecified ? '' : draft.number}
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
                    {fields
                      .slice(1)
                      .map((field) =>
                        field === 'name' ? (
                          <Autocomplete
                            key={field}
                            label={labels.name}
                            required
                            value={draft.name}
                            maxLength={150}
                            onChange={(name) => setDraft({ ...draft, name })}
                            comboboxProps={{ withinPortal: false }}
                            data={knownNames}
                            limit={8}
                          />
                        ) : (
                          <TextInput
                            key={field}
                            label={labels[field]}
                            required={!optional.includes(field)}
                            value={draft[field]}
                            maxLength={150}
                            type={field === 'date' ? 'date' : 'text'}
                            onChange={(e) => setDraft({ ...draft, [field]: e.currentTarget.value })}
                          />
                        ),
                      )}
                  </SimpleGrid>
                  {warning}
                  <Text size="sm">กรอกช่องที่มี * ให้ครบก่อนยืนยัน</Text>
                </Stack>
                <Group
                  align="flex-start"
                  wrap="nowrap"
                  pb={mobile ? 'env(safe-area-inset-bottom)' : undefined}
                >
                  {mobile && cameraButton}
                  <SimpleGrid flex={1} cols={mobile ? 1 : 2} spacing="xs">
                    {[false, true].map((again) => (
                      <Button
                        key={String(again)}
                        size={mobile ? 'md' : 'sm'}
                        variant={again ? 'light' : 'filled'}
                        disabled={
                          busy ||
                          duplicate ||
                          (!number && !numberUnspecified) ||
                          fields.some(
                            (k) =>
                              (k !== 'number' || !numberUnspecified) &&
                              ((!optional.includes(k) && !draft[k].trim()) ||
                                draft[k].length > 150),
                          )
                        }
                        onClick={() =>
                          void save(
                            original,
                            {
                              ...draft,
                              number: numberUnspecified ? '' : draft.number.trim(),
                              numberUnspecified,
                            },
                            again,
                          )
                        }
                      >
                        {again ? 'บันทึกและเพิ่มถัดไป' : 'ยืนยันบันทึก'}
                      </Button>
                    ))}
                  </SimpleGrid>
                </Group>
              </Stack>
            ))}
        </Modal>
      </Stack>
    </Paper>
  );
}
