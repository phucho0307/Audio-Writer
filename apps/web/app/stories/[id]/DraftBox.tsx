'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import RichEditor, { type RichEditorHandle } from '@/app/RichEditor';
import { api } from '@/lib/api';
import { keptDraft, savedLabel, useAutosave } from '@/lib/autosave';
import type { PMDoc } from '@/lib/prose';

/**
 * The composer, with what was left unsaved here put back. Mount it with
 * `key={keepAs}`: each place has its own draft.
 */
const DraftBox = forwardRef<
  RichEditorHandle,
  { keepAs: string | null; placeholder?: string; onChange: (doc: PMDoc, text: string) => void }
>(function DraftBox({ keepAs, placeholder, onChange }, ref) {
  const [initial] = useState(() => keptDraft(keepAs));
  const [restored, setRestored] = useState(initial !== null);
  const editor = useRef<RichEditorHandle>(null);
  const { saved, keep, forget } = useAutosave(keepAs);
  // What the editor opened with: reporting that is not typing.
  const last = useRef<string | null>(null);

  // Many paste a finished chapter and ask to hear it within half a minute.
  useEffect(() => {
    if (keepAs) api.wakeVoice();
  }, [keepAs]);

  useImperativeHandle(ref, () => ({
    setText: (t) => editor.current?.setText(t),
    setDoc: (d) => editor.current?.setDoc(d),
    clear: () => editor.current?.clear(),
    focus: () => editor.current?.focus(),
  }));

  return (
    <div className="flex flex-col gap-1.5">
      <RichEditor
        ref={editor}
        initial={initial?.doc}
        placeholder={placeholder}
        onChange={(doc, text) => {
          const json = JSON.stringify(doc);
          if (last.current !== null && last.current !== json) {
            if (text.trim()) keep(doc);
            else {
              forget();
              setRestored(false);
            }
          }
          last.current = json;
          onChange(doc, text);
        }}
      />
      <p className="min-h-[18px] text-[12px] text-[var(--color-muted)]" aria-live="polite">
        {savedLabel(saved) ?? (restored && 'Đã mở lại bản nháp bạn viết dở.')}
      </p>
    </div>
  );
});

export default DraftBox;
