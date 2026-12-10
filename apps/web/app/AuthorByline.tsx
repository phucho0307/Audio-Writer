'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Handle from './Handle';
import type { TextSource } from '@/lib/api';

/** Literary attribution for imported works; account handles for other posts. */
export default function AuthorByline({ source, handle, nested = false, className = '' }: {
  /** The imported work's source: `story.textSource`, or `chapterSource` for one chapter. */
  source?: Pick<TextSource, 'authorId' | 'authorName' | 'collectionId'> | null;
  handle?: string | null;
  nested?: boolean;
  className?: string;
}) {
  const router = useRouter();
  if (!source) return handle ? <Handle handle={handle} nested={nested} className={className} title="Tác giả" /> : null;
  const href = source.collectionId === 'chinese-drama'
    ? '/kham-pha?ke=truyen-trung'
    : source.collectionId === 'podcast-tam-su'
      ? '/kham-pha?ke=podcast'
      : `/kham-pha?tacgia=${source.authorId}`;
  const cls = `transition-colors hover:text-[var(--color-accent)] hover:underline underline-offset-2 ${className}`;
  if (!nested) return <Link href={href} className={cls} title="Tác giả">{source.authorName}</Link>;
  const go = (event: React.SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
    router.push(href);
  };
  return <span role="link" tabIndex={0} title="Tác giả" className={`cursor-pointer ${cls}`} onClick={go} onKeyDown={(event) => { if (event.key === 'Enter') go(event); }}>{source.authorName}</span>;
}
