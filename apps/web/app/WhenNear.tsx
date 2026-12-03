'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Draws its children once they are about to scroll into view. */
export default function WhenNear({ children, height }: { children: ReactNode; height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '700px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return <div ref={box} style={near ? undefined : { minHeight: height }}>{near && children}</div>;
}
