import { Suspense } from 'react';
import Reader, { ReaderSkeleton } from './Reader';
import { firstRead } from '@/lib/read-server';

type Props = {
  params: Promise<{ id: string; ch: string }>;
  searchParams: Promise<{ branch?: string | string[] }>;
};

/** The frame goes out at once and the words follow in the same response. */
export default function Page(props: Props) {
  return (
    <Suspense fallback={<ReaderSkeleton />}>
      <Loaded {...props} />
    </Suspense>
  );
}

async function Loaded({ params, searchParams }: Props) {
  const [{ id, ch }, { branch }] = await Promise.all([params, searchParams]);
  const depth = Math.max(0, Number(ch) - 1);
  return <Reader id={id} ch={ch} first={await firstRead(id, branch, depth)} />;
}
