import { Suspense } from 'react';
import Contents, { ContentsSkeleton } from './Contents';
import { firstRead } from '@/lib/read-server';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ branch?: string | string[] }> };

/** The frame goes out at once and the list follows in the same response. */
export default function Page(props: Props) {
  return (
    <Suspense fallback={<ContentsSkeleton />}>
      <Loaded {...props} />
    </Suspense>
  );
}

async function Loaded({ params, searchParams }: Props) {
  const [{ id }, { branch }] = await Promise.all([params, searchParams]);
  return <Contents id={id} first={await firstRead(id, branch, null)} />;
}
