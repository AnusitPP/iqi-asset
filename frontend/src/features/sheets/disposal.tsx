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
import { useEffect, useId, useRef, useState } from 'react';
import { get } from 'idb-keyval';
import { Camera, Gauge, Sparkles } from 'lucide-react';
import { useMediaQuery } from '@mantine/hooks';
import { z } from 'zod';
import { ApiError, getErrorMessage } from '@/lib/api-client';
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
const labelFields = z.enum(['number', 'code', 'name', 'serial', 'brand', 'model']);
const labelChoices = labelFields.options.map((value) => ({ value, label: labels[value] }));
const suggestionSchema = z.object({ field: labelFields, text: z.string().min(1).max(150) });
type Suggestion = z.infer<typeof suggestionSchema>;
const optional = ['code', 'serial', 'brand', 'model'];
const defaultLocation = 'Auditorium IQI';
function lastDisposalLocation(key: string) {
  try {
    return localStorage.getItem(key)?.trim().slice(0, 150) || defaultLocation;
  } catch {
    return defaultLocation;
  }
}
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
        z.object({
          entries: z.array(entrySchema),
          canReadLabel: z.boolean().optional(),
          labelModelName: z.string().optional(),
        }),
        { signal },
      ),
    enabled: !!user?.id,
    refetchOnWindowFocus: 'always',
  });
  const registry = useQuery({
    queryKey: ['asset-report-preview'],
    queryFn: ({ signal }) => systemService.fetchAssetReport(api, signal),
  });
  const [headers = [], ...rows] = registry.data?.rows ?? [];
  const items = list.data?.entries ?? [];
  const locationPreference = `disposal:last-location:${user?.id ?? ''}`;
  const knownLocations = [...new Set([
    defaultLocation,
    ...items.map((item) => item.location.trim()).filter(Boolean),
  ])];
  const knownNames = [...new Set(items.map((item) => item.name.trim()).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'th'),
  );

  const [draft, setDraft] = useState<Entry>();
  const quotaId = useId();
  const quota = useQuery({
    queryKey: ['disposal-ocr-quota', user?.id],
    queryFn: ({ signal }) =>
      api.request(
        disposalPath + '/ocr-quota',
        z.object({
          quota: z
            .object({ used: z.number().int().nonnegative(), limit: z.number().int().positive() })
            .nullable(),
        }),
        { signal },
      ),
    enabled: !!draft && list.data?.canReadLabel === true,
    retry: false,
    refetchOnWindowFocus: 'always',
  });
  const dailyQuota = quota.data?.quota;
  const remainingQuota = dailyQuota ? Math.max(0, dailyQuota.limit - dailyQuota.used) : null;
  const [exhaustedModel, setExhaustedModel] = useState<string>();
  const quotaExhausted = remainingQuota === 0 ||
    (Boolean(exhaustedModel) && exhaustedModel === list.data?.labelModelName);
  const [original, setOriginal] = useState<Entry>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [readProgress, setReadProgress] = useState<number | null>(null);
  useEffect(() => {
    if (!reading) return;
    // shortcut: elapsed time is an estimate until the OCR endpoint reports progress.
    const start = Date.now();
    const move = setInterval(() => {
      setReadProgress((current) =>
        current === null || current === 100
          ? current
          : Math.min(95, Math.max(1, Math.floor((Date.now() - start) / 220))),
      );
    }, 200);
    return () => clearInterval(move);
  }, [reading]);
  const [excludedPhotos, setExcludedPhotos] = useState<number[]>([]);
  const [numberUnspecified, setNumberUnspecified] = useState(false);
  const resetCamera = useRef<() => void>(null);
  const resetGallery = useRef<() => void>(null);
  const selectedPhotos = draft?.photos.filter((_, index) => !excludedPhotos.includes(index)) ?? [];
  const [readNote, setReadNote] = useState('');
  const [suggestions, setSuggestions] = useState<
    (Suggestion & { target: Suggestion['field']; applied?: boolean })[]
  >([]);
  const displayedProgress = reading || suggestions.length > 0 ? readProgress : null;
  const [retryAt, setRetryAt] = useState(0);
  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => setRetryAt(0), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);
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
  function open(item?: Entry, local = false) {
    setError('');
    setExhaustedModel(undefined);
    setOriginal(local ? undefined : item);
    setNumberUnspecified(Boolean(item && !item.number.trim()));
    clearReadResults();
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
        location: lastDisposalLocation(locationPreference),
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
      if (!previous && next?.location.trim()) {
        try {
          localStorage.setItem(locationPreference, next.location.trim());
        } catch {
          // A blocked preference store does not affect the saved disposal record.
        }
      }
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
      clearReadResults();
    } catch (error) {
      setError(getErrorMessage(error));
    } finally {
      resetCamera.current?.();
      resetGallery.current?.();
      setBusy(false);
    }
  }
  function clearReadResults() {
    setSuggestions([]);
    setReadNote('');
    setReadProgress(null);
  }
  async function readLabel() {
    if (busy || quotaExhausted || !selectedPhotos.length || retryAt > Date.now()) return;
    setSuggestions([]);
    setBusy(true);
    setReading(true);
    setReadProgress(1);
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
        { method: 'POST', body: { photos }, signal: AbortSignal.timeout(40000) },
      );
      setSuggestions(result.map((item) => ({ ...item, target: item.field })));
      setReadNote(
        result.length
          ? 'ตรวจข้อความกับป้าย แล้วเลือกช่องที่ต้องการกรอก'
          : 'อ่านข้อมูลจากรูปนี้ไม่ชัด ลองอีกครั้งหรือกรอกเองได้',
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === 'OCR_DAILY_QUOTA_EXHAUSTED') {
        setExhaustedModel(list.data?.labelModelName);
      } else if (error instanceof ApiError && [402, 429].includes(error.status)) {
        const retry = error.retryAfter;
        const now = Date.now();
        const retryTime = retry
          ? /^\d+$/.test(retry)
            ? now + Number(retry) * 1000
            : Date.parse(retry)
          : NaN;
        setRetryAt(Math.max(now + 1000, Number.isFinite(retryTime) ? retryTime : now + 15000));
      } else setError(getErrorMessage(error));
    } finally {
      setReadProgress(100);
      void quota.refetch();
      setReading(false);
      setBusy(false);
    }
  }
  const photoPicker = (
    <Group gap="xs">
      <FileButton
        resetRef={resetCamera}
        accept="image/*"
        capture="environment"
        onChange={(file) => addPhotos(file ? [file] : [])}
      >
        {(props) => (
          <ActionIcon
            {...props}
            size={44}
            variant="light"
            aria-label="ถ่ายรูป"
            title="ถ่ายรูป"
            disabled={busy || !draft || draft.photos.length >= 6}
          >
            <Camera size={20} aria-hidden="true" />
          </ActionIcon>
        )}
      </FileButton>
      <FileButton resetRef={resetGallery} accept="image/*" multiple onChange={addPhotos}>
        {(props) => (
          <Button
            {...props}
            size={mobile ? 'md' : 'sm'}
            variant="default"
            disabled={busy || !draft || draft.photos.length >= 6}
          >
            เลือกรูปจากเครื่อง
          </Button>
        )}
      </FileButton>
    </Group>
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
          title="ตรวจสอบรายการเสนอจำหน่าย"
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
            if (!busy) setDraft(undefined);
          }}
          size="lg"
          closeOnEscape={!busy}
          closeOnClickOutside={false}
          withCloseButton={!busy}
        >
          {draft && (
            <Stack flex={1} mih={0}>
              <Stack gap="md" flex={1} mih={0} style={mobile ? { overflowY: 'auto' } : undefined}>
                <Stack gap="xs">
                  <Text fw={600}>รูปหลักฐาน ({draft.photos.length}/6)</Text>
                  {!mobile && photoPicker}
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
                              disabled={busy}
                              checked={!excludedPhotos.includes(index)}
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                clearReadResults();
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
                              clearReadResults();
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
                        disabled={busy || quotaExhausted || retryAt > 0 || !selectedPhotos.length}
                        aria-busy={reading}
                        aria-describedby={reading ? undefined : quotaId}
                        leftSection={
                          displayedProgress !== null && (
                            <span style={{ position: 'absolute', insetInlineStart: 12 }}>
                              {displayedProgress}%
                            </span>
                          )
                        }
                        rightSection={
                          !reading &&
                          remainingQuota !== null && (
                            <Stack
                              aria-hidden="true"
                              gap={2}
                              align="center"
                              style={{
                                position: 'absolute',
                                insetInlineEnd: 12,
                                fontSize: 11,
                                lineHeight: 1,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Gauge size={14} />
                              <span>เหลือ {remainingQuota} ครั้ง</span>
                            </Stack>
                          )
                        }
                        styles={{
                          root: {
                            backgroundColor: '#eceaff',
                            backgroundImage:
                              'linear-gradient(to right, #b4a1f2, #8bc5ef), linear-gradient(105deg, #f3eaff, #e4f2ff)',
                            border: '1px solid #c8b8ee',
                            boxShadow: '0 1px 3px #45347522',
                            color: '#312052',
                            fontWeight: reading ? 700 : undefined,
                            paddingInline: '4.75rem',
                            minHeight: 'var(--button-height)',
                            height: 'auto',
                            paddingBlock: 8,
                            backgroundRepeat: 'no-repeat',
                            backgroundPosition: 'left center',
                            backgroundSize: `${displayedProgress ?? 0}% 100%, 100% 100%`,
                            transition: 'background-size 200ms linear',
                          },
                          label: { whiteSpace: 'normal', textAlign: 'center', height: 'auto' },
                          section: { margin: 0 },
                        }}
                        onClick={() => void readLabel()}
                      >
                        {reading ? (
                          'กำลังอ่านข้อความ'
                        ) : readProgress === 100 ? (
                          suggestions.length > 0 ? (
                            'อ่านสำเร็จ'
                          ) : (
                            'กรุณาลองอีกครั้ง'
                          )
                        ) : (
                          <>
                            <Sparkles
                              size={16}
                              aria-hidden="true"
                              style={{
                                color: '#7041bb',
                                marginInlineEnd: 6,
                                verticalAlign: 'middle',
                              }}
                            />
                            ตรวจด้วย {list.data.labelModelName ?? 'AI'}
                          </>
                        )}{' '}
                        ({selectedPhotos.length} รูป)
                      </Button>
                      <span id={quotaId} hidden>
                        {dailyQuota
                          ? `โควตาวันนี้เหลือ ${remainingQuota} ครั้ง`
                          : 'ยังดูโควตาวันนี้ไม่ได้'}
                      </span>
                    </>
                  )}
                </Stack>
                {(quotaExhausted || retryAt > 0) && (
                  <Alert
                    color="orange"
                    role="alert"
                    title={quotaExhausted ? 'โควต้าอ่านรูปวันนี้หมดแล้ว' : 'AI อ่านรูปไม่ได้ชั่วคราว'}
                  >
                    <Stack gap="xs" align="flex-start">
                      <Text size="sm">
                        {quotaExhausted
                          ? 'กรอกข้อมูลเองได้ หรือรอให้โควต้ารอบใหม่เปิด'
                          : 'ถึงขีดจำกัดการใช้งาน กรุณารอสักครู่แล้วลองอีกครั้ง หรือกรอกข้อมูลเอง'}
                      </Text>
                      {can('USER_MANAGE') && (
                        <Button
                          component="a"
                          href="/admin-permissions#ocr-settings"
                          target="_blank"
                          rel="noopener noreferrer"
                          size="xs"
                          variant="light"
                          color="orange"
                        >
                          เปลี่ยนโมเดล
                        </Button>
                      )}
                    </Stack>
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
                  label="ไม่ระบุเลขครุภัณฑ์"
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
                      field === 'name' || field === 'location' ? (
                        <Autocomplete
                          key={field}
                          label={labels[field]}
                          required
                          value={draft[field]}
                          maxLength={150}
                          onChange={(value) => setDraft({ ...draft, [field]: value })}
                          comboboxProps={{ withinPortal: false }}
                          data={field === 'location' ? knownLocations : knownNames}
                          filter={
                            field === 'location'
                              ? ({ options, search, limit }) => {
                                  if (knownLocations.includes(search)) return options.slice(0, limit);
                                  const query = search.trim().toLocaleLowerCase('th');
                                  return options.filter((option) =>
                                    'label' in option && option.label.toLocaleLowerCase('th').includes(query),
                                  ).slice(0, limit);
                                }
                              : undefined
                          }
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
              <Stack gap="xs" pb={mobile ? 'env(safe-area-inset-bottom)' : undefined}>
                {mobile && photoPicker}
                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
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
                            ((!optional.includes(k) && !draft[k].trim()) || draft[k].length > 150),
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
              </Stack>
            </Stack>
          )}
        </Modal>
      </Stack>
    </Paper>
  );
}
