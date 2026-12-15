import { Suspense } from 'react';
import { AccountViewPreview } from '@/features/users/account-view-preview';

export default function Page() {
  return (
    <Suspense>
      <AccountViewPreview />
    </Suspense>
  );
}
