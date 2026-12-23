import { Alert, Button, SimpleGrid, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';

export function DisposalCamera({
  count,
  busy,
  onCapture,
  onDone,
}: {
  count: number;
  busy: boolean;
  onCapture: (file: File) => Promise<void>;
  onDone: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let closed = false;
    let stream: MediaStream | undefined;
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 } },
        });
        if (closed || !video.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.current.srcObject = stream;
        await video.current.play();
      } catch {
        if (!closed) setError('เปิดกล้องไม่ได้ ตรวจสิทธิ์กล้อง หรือกลับไปแนบรูปจากเครื่อง');
      }
    }
    void start();
    return () => {
      closed = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  async function takePhoto() {
    const preview = video.current;
    if (busy || capturing || count >= 6 || !preview?.videoWidth) return;
    setCapturing(true);
    setError('');
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(preview.videoWidth, preview.videoHeight));
      canvas.width = Math.max(1, Math.round(preview.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(preview.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.drawImage(preview, 0, 0, canvas.width, canvas.height);
      const photo = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Capture failed'))),
          'image/jpeg',
          0.9,
        ),
      );
      await onCapture(new File([photo], 'capture.jpg', { type: 'image/jpeg' }));
    } catch {
      setError('ถ่ายรูปไม่สำเร็จ กรุณาลองอีกครั้ง');
    } finally {
      setCapturing(false);
    }
  }
  return (
    <Stack gap="sm" flex={1} mih={0}>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        aria-label="ภาพจากกล้อง"
        onCanPlay={() => setReady(true)}
        style={{
          width: '100%',
          height: 'min(55dvh, 480px)',
          objectFit: 'contain',
          background: '#171717',
          borderRadius: 8,
        }}
      />
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      <Text role="status" size="sm">
        {!ready && !error ? 'กำลังเปิดกล้อง…' : 'รูปหลักฐาน ' + count + '/6'}
      </Text>
      <SimpleGrid cols={2} mt="auto" spacing="xs" pb="env(safe-area-inset-bottom)">
        <Button
          size="md"
          disabled={!ready || busy || capturing || count >= 6}
          onClick={() => void takePhoto()}
        >
          ถ่ายภาพ
        </Button>
        <Button size="md" variant="light" disabled={busy || capturing} onClick={onDone}>
          ถ่ายเสร็จ
        </Button>
      </SimpleGrid>
    </Stack>
  );
}
