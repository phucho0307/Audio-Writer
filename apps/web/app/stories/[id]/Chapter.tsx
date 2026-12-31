'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, api, type Contribution, type TextSource } from '@/lib/api';
import RichEditor, { type RichEditorHandle } from '@/app/RichEditor';
import RichText from '@/app/RichText';
import { docOf, type PMDoc } from '@/lib/prose';
import { draftKey, keptDraft, savedLabel, useAutosave, type Kept } from '@/lib/autosave';
import { useAuth } from '@/lib/useAuth';
import { chapterAuthorHandle } from '@/lib/chapter-author';
import AuthorByline from '@/app/AuthorByline';

/**
 * One chapter, and its editor.
 *
 * Which chapter is open is owned by the page rather than this component, so
 * the contents list can open one directly - picking a chapter from the list is
 * how you get here, and that only works if something above both knows.
 */
export default function Chapter({
  chapter,
  source,
  inherited,
  isLast,
  onlyOfBranch = false,
  canEdit,
  editing,
  onOpen,
  onClose,
  onChange,
}: {
  chapter: Contribution;
  /** The imported author, when the chapter is one of an imported work's own. */
  source: TextSource | null;
  inherited: boolean;
  isLast: boolean;
  /** Its branch's only chapter of its own - deleting it deletes the branch. */
  onlyOfBranch?: boolean;
  canEdit: boolean;
  editing: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChange: () => Promise<void> | void;
}) {
  const [draft, setDraft] = useState(chapter.textPlain);
  const [titleDraft, setTitleDraft] = useState(chapter.title ?? '');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editorRef = useRef<RichEditorHandle>(null);
  const [doc, setDoc] = useState<PMDoc | null>(null);
  // The document as the editor first reported it. Comparing text alone
  // would call a bold-only change "unchanged" and refuse to save it.
  const baseline = useRef<string | null>(null);
  const [docJson, setDocJson] = useState<string | null>(null);

  const { user } = useAuth();
  const keepAs = user && canEdit && !inherited ? draftKey(user.id, `chapter:${chapter.id}`) : null;
  const { saved, keep, forget } = useAutosave(keepAs);
  /** An edit left unsaved last time, put back when the editor opens. */
  const [kept, setKept] = useState<Kept | null>(null);
  useEffect(() => setKept(editing ? null : keptDraft(keepAs)), [keepAs, editing]);
  // Read as the editor opens, before it mounts with its starting document.
  const opening = useRef<Kept | null>(null);
  const wasEditing = useRef(false);
  if (editing && !wasEditing.current) opening.current = keptDraft(keepAs);
  wasEditing.current = editing;

  // Reset from the server copy each time it opens - cancelling throws the
  // edit away, so it does not come back - unless one was left unsaved.
  useEffect(() => {
    if (!editing) return;
    setDraft(chapter.textPlain);
    setTitleDraft(opening.current?.title ?? chapter.title ?? '');
    setError(null);
    // Restored words differ from the saved chapter from the first moment.
    baseline.current = opening.current ? '' : null;
    setDocJson(null);
    setTimeout(() => editorRef.current?.focus(), 0);
  }, [editing, chapter.textPlain, chapter.title]);

  const dirty =
    (docJson !== null && docJson !== baseline.current) ||
    titleDraft !== (chapter.title ?? '');
  const authorHandle = chapterAuthorHandle(chapter);

  async function save() {
    setBusy(true);
    setError(null);
    api.wakeVoice();
    try {
      await api.editChapter(chapter.id, {
        textPlain: draft,
        ...(doc ? { content: doc } : {}),
        title: titleDraft.trim() || undefined,
      });
      forget();
      opening.current = null;
      await onChange();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteChapter(chapter.id);
      forget();
      onClose();
      // The branch went with its last chapter, so there is nothing left on
      // this page to show. Back to the story itself - dropping ?branch=.
      if (res.branchDeleted) {
        window.location.href = window.location.pathname;
        return;
      }
      await onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (e as Error).message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      id={`chuong-${chapter.depth + 1}`}
      className="group/ch flex scroll-mt-6 flex-col gap-1.5"
    >
      <div className="label flex items-center gap-2.5">
        {/* `depth` is 0-based - it is a position in the chain, not a
            chapter number. Everywhere it is shown to a reader it gets +1. */}
        <span>Chương {chapter.depth + 1}</span>
        <AuthorByline source={source} handle={authorHandle} className="normal-case tracking-normal" />
        {inherited && <span className="opacity-60">· kế thừa</span>}

        {/* Inherited chapters belong to the branch they came from; editing one
            here would rewrite somebody else's story.

            Always visible rather than hover-revealed: deleting the last
            chapter makes the one before it the last, and hunting for a hover
            target that moved is what made deleting a few feel impossible. */}
        {canEdit && !inherited && !editing && (
          <span className="ml-auto flex items-center gap-1.5 normal-case tracking-normal">
            <button onClick={onOpen} className="btn btn-quiet btn-sm">
              Sửa
            </button>
            {kept && <span className="text-[12px] text-[var(--color-accent)]">có bản nháp chưa lưu</span>}
            {isLast &&
              (confirming ? (
                <>
                  {/* Deleting a chapter cannot be undone, so the confirmation
                      says which one rather than just "are you sure?" - the
                      sentence is the safeguard. */}
                  <span className="text-[12px] text-[var(--color-son)]">
                    {onlyOfBranch
                      ? `Xoá chương ${chapter.depth + 1}? Đây là chương duy nhất của nhánh, nên nhánh cũng bị xoá.`
                      : `Xoá chương ${chapter.depth + 1}?`}
                  </span>
                  <button
                    onClick={remove}
                    disabled={busy}
                    className="btn btn-danger btn-sm"
                  >
                    {busy ? 'Đang xoá…' : 'Xoá'}
                  </button>
                  <button
                    onClick={() => setConfirming(false)}
                    className="btn btn-quiet btn-sm"
                  >
                    Huỷ
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setConfirming(true)}
                  className="btn btn-quiet btn-sm hover:text-[var(--color-son)]"
                >
                  Xoá
                </button>
              ))}
          </span>
        )}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2.5 rounded-[5px] border border-[var(--color-accent-line)] bg-[var(--color-surface)] p-3.5">
          <input
            value={titleDraft}
            onChange={(e) => {
              setTitleDraft(e.target.value);
              if (doc) keep(doc, e.target.value);
            }}
            placeholder="Tên chương (không bắt buộc)"
            className="field"
          />
          <RichEditor
            ref={editorRef}
            initial={opening.current?.doc ?? docOf(chapter)}
            minHeight="18rem"
            onChange={(d, text) => {
              const j = JSON.stringify(d);
              if (baseline.current === null) baseline.current = j;
              // The first report is the starting document, not typing.
              else if (docJson !== null && j !== docJson) keep(d, titleDraft);
              setDoc(d);
              setDocJson(j);
              setDraft(text);
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={save}
              disabled={busy || !draft.trim() || !dirty}
              className="btn btn-primary btn-sm"
            >
              {busy ? 'đang lưu…' : 'lưu thay đổi'}
            </button>
            <button
              onClick={() => {
                forget();
                onClose();
              }}
              className="btn btn-quiet btn-sm"
            >
              Huỷ
            </button>
            {dirty && (
              <span className="flex items-center gap-1.5 text-[12px] text-[var(--color-accent)]">
                <span className="dot dot-on" aria-hidden />
                {savedLabel(saved) ?? (opening.current ? 'bản nháp viết dở, chưa lưu vào chương' : 'chưa lưu')}
              </span>
            )}
            <span className="text-[11.5px] text-[var(--color-faint)]">
              Sửa lời thì phải tạo lại giọng đọc cho chương này
            </span>
          </div>
        </div>
      ) : (
        <>
          {chapter.title && (
            <h3 className="display text-[19px]">{chapter.title}</h3>
          )}
          <div className="font-serif text-[17.5px] leading-[1.78] [&_p]:mb-[0.9em]">
            <RichText doc={docOf(chapter)} />
          </div>
        </>
      )}

      {error && <p className="text-[12px] text-[var(--color-son)]">{error}</p>}
    </div>
  );
}
