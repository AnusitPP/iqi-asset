import { ActionIcon, Alert, Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { Camera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function DisposalCamera({
  stream,
  permissionError,
  count,
  busy,
  onCapture,
  onDone,
}: {
  stream?: MediaStream;
  permissionError: string;
  count: number;
  busy: boolean;
  onCapture: (file: File) => Promise<void>;
  onDone: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState('');
  const resetNativeCamera = useRef<() => void>(null);
  useEffect(() => {
    const preview = video.current;
    if (!stream || !preview) return;
    let closed = false;
    preview.srcObject = stream;
    void preview.play().catch(() => {
      if (!closed) setError('Safari เล่นภาพจากกล้องไม่ได้ ลองถ่ายด้วยกล้องของเครื่อง');
    });
    return () => {
      closed = true;
      preview.srcObject = null;
    };
  }, [stream]);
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
      {!permissionError && (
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
      )}
      {(error || permissionError) && (
        <Alert color="red" role="alert">
          {permissionError || error}
        </Alert>
      )}
      <Text role="status" size="sm">
        {!ready && !error && !permissionError ? 'กำลังเปิดกล้อง…' : 'รูปหลักฐาน ' + count + '/6'}
      </Text>
      <Group mt="auto" gap="xs" pb="env(safe-area-inset-bottom)">
        {!ready || permissionError ? (
          <FileButton
            resetRef={resetNativeCamera}
            accept="image/*"
            capture="environment"
            onChange={async (file) => {
              if (file) await onCapture(file);
              resetNativeCamera.current?.();
            }}
          >
            {(props) => (
              <Button {...props} variant="light" disabled={busy || count >= 6}>
                ถ่ายด้วยกล้องของเครื่อง
              </Button>
            )}
          </FileButton>
        ) : (
          <ActionIcon
            size={44}
            aria-label="ถ่ายภาพ"
            title="ถ่ายภาพ"
            disabled={!ready || busy || capturing || count >= 6}
            onClick={() => void takePhoto()}
          >
            <Camera size={20} aria-hidden="true" />
          </ActionIcon>
        )}
        <Button size="md" variant="light" disabled={busy || capturing} onClick={onDone}>
          {!ready || permissionError ? 'กลับไปที่ฟอร์ม' : 'ถ่ายเสร็จ'}
        </Button>
      </Group>
    </Stack>
  );
}
