import { Button, Group, Stack, Text, NativeSelect, FileButton } from '@mantine/core';
import { useState } from 'react';
import { preparePhotoForUpload, validatePhotoUploadSelection } from '../photos/photo-utils';
import type { Bbox } from 'tesseract.js';

const targets = {
  number: 'เลขครุภัณฑ์',
  code: 'รหัสเพิ่มเติม',
  serial: 'Serial Number',
  brand: 'ยี่ห้อ',
  model: 'รุ่น',
};
type Hit = { text: string; box: Bbox };
function originalBox(box: Bbox, width: number, height: number, angle: number): Bbox {
  const points = [box.x0, box.x1].flatMap((x) =>
    [box.y0, box.y1].map((y) => ({
      x: width / 2 + (x - width / 2) * Math.cos(angle) + (y - height / 2) * Math.sin(angle),
      y: height / 2 - (x - width / 2) * Math.sin(angle) + (y - height / 2) * Math.cos(angle),
    })),
  );
  return {
    x0: Math.max(0, Math.min(...points.map((p) => p.x))),
    x1: Math.min(width, Math.max(...points.map((p) => p.x))),
    y0: Math.max(0, Math.min(...points.map((p) => p.y))),
    y1: Math.min(height, Math.max(...points.map((p) => p.y))),
  };
}
type OcrEngine = 'tesseract' | 'paddle';
const paddleEnabled = process.env.NEXT_PUBLIC_IQI_PADDLE_COMPARE === '1';
let paddle:
  | Promise<Awaited<ReturnType<typeof import('@paddleocr/paddleocr-js').PaddleOCR.create>>>
  | undefined;

function loadPaddle(worker: boolean) {
  return import('@paddleocr/paddleocr-js')
    .then(({ PaddleOCR }) =>
      PaddleOCR.create({
        textDetectionModelName: 'PP-OCRv5_mobile_det',
        textDetectionModelAsset: { url: '/ocr/PP-OCRv5_mobile_det.tar' },
        textRecognitionModelName: 'th_PP-OCRv5_mobile_rec',
        textRecognitionModelAsset: {
          url: '/ocr/th_PP-OCRv5_mobile_rec.tar',
        },
        worker,
        textRecognitionBatchSize: 1,
        ortOptions: { backend: 'wasm', numThreads: 1, wasmPaths: '/ocr/runtime/' },
      }),
    )
    .catch((error) => {
      paddle = undefined;
      throw error;
    });
}

async function paddleHits(blob: Blob, onReady: () => void): Promise<Hit[]> {
  paddle ??= loadPaddle(typeof OffscreenCanvas === 'function');
  const reader = await paddle;
  onReady();
  async function predict(engine: Awaited<ReturnType<typeof loadPaddle>>) {
    const [result] = await engine.predict(blob, {
      textDetLimitType: 'max',
      textDetLimitSideLen: 1280,
      textDetMaxSideLimit: 1280,
    });
    return result;
  }
  let result;
  try {
    result = await predict(reader);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !/OffscreenCanvas|2D canvas context in the OCR worker/.test(error.message)
    )
      throw error;
    await reader.dispose();
    paddle = loadPaddle(false);
    result = await predict(await paddle);
  }
  return (result?.items ?? []).flatMap(({ poly, text }) => {
    if (!text.trim() || !poly.length) return [];
    const x = poly.map((point) => point[0]);
    const y = poly.map((point) => point[1]);
    return [
      {
        text: text.trim(),
        box: { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) },
      },
    ];
  });
}

async function detect(blob: Blob, engine: OcrEngine, onPaddleReady: () => void = () => {}) {
  const hits: Hit[] = [];
  const errors: string[] = [];
  try {
    const { readBarcodes } = await import('zxing-wasm/reader');
    for (const { text, position } of await readBarcodes(blob, {
      tryHarder: true,
      maxNumberOfSymbols: 64,
    })) {
      const points = [
        position.topLeft,
        position.topRight,
        position.bottomLeft,
        position.bottomRight,
      ];
      const x = points.map((p) => p.x),
        y = points.map((p) => p.y);
      if (text)
        hits.push({
          text,
          box: { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) },
        });
    }
  } catch {
    errors.push('Barcode/QR');
  }
  try {
    if (engine === 'paddle') {
      hits.push(...(await paddleHits(blob, onPaddleReady)));
      return { hits, errors };
    }
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await new Promise<import('tesseract.js').Worker>((resolve, reject) => {
      createWorker(['tha', 'eng'], undefined, { errorHandler: reject }).then(resolve, reject);
    });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      let { data } = await worker.recognize(blob, {}, { blocks: true });
      let angle = 0;
      let width = 0;
      let height = 0;
      if (!data.text?.trim() || data.confidence < 65) {
        const bitmap = await createImageBitmap(blob);
        try {
          ({ width, height } = bitmap);
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx)
            for (const tilt of [-7, 7]) {
              const rotation = (tilt * Math.PI) / 180;
              ctx.fillStyle = '#fff';
              ctx.fillRect(0, 0, width, height);
              ctx.save();
              ctx.translate(width / 2, height / 2);
              ctx.rotate(rotation);
              ctx.drawImage(bitmap, -width / 2, -height / 2);
              ctx.restore();
              const { data: candidate } = await worker.recognize(canvas, {}, { blocks: true });
              if (
                candidate.text.trim() &&
                (!data.text?.trim() || candidate.confidence > data.confidence)
              ) {
                data = candidate;
                angle = rotation;
              }
              if (data.text?.trim() && data.confidence >= 80) break;
            }
        } finally {
          bitmap.close();
        }
      }
      const add = (text: string, box: Bbox) => {
        if (text.trim())
          hits.push({
            text: text.trim(),
            box: angle ? originalBox(box, width, height, angle) : box,
          });
      };
      for (const block of data.blocks ?? [])
        for (const paragraph of block.paragraphs)
          for (const line of paragraph.lines) {
            for (const word of line.words) add(word.text, word.bbox);
            if (line.words.length > 1) add(line.text, line.bbox);
          }
    } finally {
      await worker.terminate();
    }
  } catch {
    errors.push(engine === 'paddle' ? 'PaddleOCR' : 'Tesseract');
  }
  return { hits, errors };
}

export function SmartScan({
  photos,
  onPhotos,
  onPick,
  busy,
  setBusy,
}: {
  photos: string[];
  onPhotos: (photos: string[]) => void;
  onPick: (field: keyof typeof targets, text: string) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const [target, setTarget] = useState<keyof typeof targets>('number');
  const [message, setMessage] = useState('');
  const [results, setResults] = useState<
    Record<number, { hits: Hit[]; width: number; height: number; source: Blob; engine: OcrEngine }>
  >({});
  const [engine, setEngine] = useState<OcrEngine>('tesseract');
  const [index, setIndex] = useState(0);
  const result = results[index];
  async function recognize(
    i: number,
    source: Blob,
    width: number,
    height: number,
    mode: OcrEngine,
  ) {
    setResults((current) => ({
      ...current,
      [i]: { hits: [], width, height, source, engine: mode },
    }));
    let active = true;
    let phase = 'โหลด PaddleOCR';
    if (mode === 'paddle') setMessage('กำลังโหลด PaddleOCR…');
    const run = async (reader: OcrEngine) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([
        detect(source, reader, () => {
          if (!active) return;
          phase = 'อ่านภาพด้วย PaddleOCR';
          setMessage('PaddleOCR กำลังอ่านภาพ…');
        }),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), reader === 'paddle' ? 55000 : 90000);
        }),
      ]).finally(() => clearTimeout(timer));
    };
    let detection = await run(mode);
    active = false;
    let notice = '';
    if (mode === 'paddle' && (!detection || detection.errors.includes('PaddleOCR'))) {
      notice = phase + (detection ? ' ไม่สำเร็จ' : ' หมดเวลา');
      setMessage(notice + ' กำลังลอง Tesseract…');
      mode = 'tesseract';
      detection = await run(mode);
    }
    if (!detection) {
      setMessage((notice ? notice + ' และ ' : '') + 'สแกนหมดเวลา เก็บภาพไว้แล้ว');
      return;
    }
    const { hits, errors } = detection;
    setResults((current) => ({ ...current, [i]: { hits, width, height, source, engine: mode } }));
    setMessage(
      notice
        ? notice +
            (errors.includes('Tesseract')
              ? ' และ Tesseract อ่านภาพไม่สำเร็จ'
              : hits.length
                ? ' ผลที่แสดงมาจาก Tesseract'
                : ' และ Tesseract ไม่พบข้อความ')
        : errors.length
          ? 'อ่านด้วย ' + errors.join(', ') + ' ไม่สำเร็จ ลองอีกครั้งหรือสลับตัวอ่าน'
          : hits.length
            ? ''
            : 'ไม่พบข้อความ ลองสลับตัวอ่านหรือถ่ายใกล้ขึ้น',
    );
  }
  async function compare() {
    if (!result || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await recognize(index, result.source, result.width, result.height, engine);
    } finally {
      setBusy(false);
    }
  }
  async function scan(file: File | null) {
    if (!file) return;
    setBusy(true);
    setMessage('');
    try {
      validatePhotoUploadSelection([file], 6 - photos.length);
      const blob = await preparePhotoForUpload(file, 350000);
      const scanImage = await preparePhotoForUpload(file, 2_000_000, 2800);
      const bitmap = await createImageBitmap(scanImage);
      const { width, height } = bitmap;
      bitmap.close();
      const src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      onPhotos([...photos, src]);
      setIndex(photos.length);
      await recognize(photos.length, scanImage, width, height, engine);
    } catch {
      setMessage('เพิ่มภาพไม่สำเร็จ กรุณาตรวจสอบไฟล์ภาพ');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack gap="xs">
      {paddleEnabled && (
        <Group align="end" grow>
          <NativeSelect
            label="ตัวอ่านข้อความ"
            disabled={busy}
            value={engine}
            data={[
              { value: 'tesseract', label: 'Tesseract' },
              { value: 'paddle', label: 'PaddleOCR PP-OCRv5' },
            ]}
            onChange={(e) => setEngine(e.currentTarget.value as OcrEngine)}
          />
          <Button variant="light" disabled={busy || !result} onClick={compare}>
            อ่านรูปเดิมอีกครั้ง
          </Button>
        </Group>
      )}
      {paddleEnabled && result && (
        <Text size="sm">
          ผลจาก {result.engine === 'paddle' ? 'PaddleOCR PP-OCRv5' : 'Tesseract'}
        </Text>
      )}
      <Text size="sm" c="dimmed">
        ถ่ายป้ายให้เต็มภาพ ตั้งกล้องตรง และเลี่ยงแสงสะท้อน
      </Text>
      <Group grow>
        <FileButton accept="image/*" capture="environment" onChange={scan}>
          {(props) => (
            <Button {...props} size="md" disabled={busy || photos.length >= 6}>
              ถ่ายรูปป้าย
            </Button>
          )}
        </FileButton>
        <FileButton accept="image/*" onChange={scan}>
          {(props) => (
            <Button {...props} size="md" variant="default" disabled={busy || photos.length >= 6}>
              เพิ่มรูป ({photos.length}/6)
            </Button>
          )}
        </FileButton>
      </Group>
      <Text role="status" size="sm">
        {message || (busy ? 'กำลังสแกนบนเครื่อง…' : '')}
      </Text>
      {photos.length > 0 && (
        <>
          <Group>
            {photos.map((_, i) => (
              <Button
                key={i}
                size="xs"
                variant={i === index ? 'filled' : 'light'}
                onClick={() => setIndex(i)}
              >
                รูป {i + 1}
              </Button>
            ))}
            <Button
              color="red"
              variant="subtle"
              disabled={busy}
              onClick={() => {
                onPhotos(photos.filter((_, i) => i !== index));
                setResults(
                  Object.fromEntries(
                    Object.entries(results)
                      .filter(([i]) => Number(i) !== index)
                      .map(([i, r]) => [Number(i) > index ? Number(i) - 1 : Number(i), r]),
                  ),
                );
                setIndex(0);
                setMessage('');
              }}
            >
              ลบรูปนี้
            </Button>
          </Group>
          <NativeSelect
            label="แตะข้อความเพื่อใส่ในช่อง"
            value={target}
            data={Object.entries(targets).map(([value, label]) => ({ value, label }))}
            onChange={(e) => setTarget(e.currentTarget.value as keyof typeof targets)}
          />
          <div style={{ position: 'relative' }}>
            <img
              alt="ภาพหลักฐานที่เลือก"
              src={photos[index]}
              style={{ width: '100%', display: 'block' }}
            />
            {result?.hits.map(({ text, box: b }, i) => (
              <button
                type="button"
                key={i}
                aria-label={text}
                onClick={() => onPick(target, text)}
                style={{
                  position: 'absolute',
                  padding: 0,
                  border: '2px solid #00e5ff',
                  background: '#0088ff21',
                  cursor: 'pointer',
                  left: (b.x0 / result.width) * 100 + '%',
                  top: (b.y0 / result.height) * 100 + '%',
                  width: ((b.x1 - b.x0) / result.width) * 100 + '%',
                  height: ((b.y1 - b.y0) / result.height) * 100 + '%',
                  zIndex: Math.round(10000 / (1 + b.x1 - b.x0)),
                }}
              />
            ))}
          </div>
          <Group gap={5} mah={160} style={{ overflow: 'auto' }}>
            {result?.hits.map(({ text }, i) => (
              <Button
                key={i}
                variant="light"
                size="xs"
                styles={{
                  label: { whiteSpace: 'normal', overflowWrap: 'anywhere' },
                  root: { height: 'auto', minHeight: 36, maxWidth: '100%' },
                }}
                onClick={() => onPick(target, text)}
              >
                {text}
              </Button>
            ))}
          </Group>
        </>
      )}
    </Stack>
  );
}
