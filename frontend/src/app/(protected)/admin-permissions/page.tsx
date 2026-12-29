'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function Page() {
  const router = useRouter();
  useEffect(() => {
    const section = window.location.hash === '#ocr-settings' ? 'ocr-settings' : 'admin-permissions';
    router.replace(`/settings#${section}`);
  }, [router]);
  return null;
}
