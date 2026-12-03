"use client";

import { thumbUrl } from '@/lib/thumb';
import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/useAuth";
import AudioPlayer from "./AudioPlayer";
import PublishPanel from "./PublishPanel";
import StoryCover from "../../StoryCover";
import Chapter from "./Chapter";
import type { RichEditorHandle } from "../../RichEditor";
import DraftBox from "./DraftBox";
import { draftKey } from "@/lib/autosave";
import { concatDocs, docOf, textToDoc, type PMDoc } from "@/lib/prose";
import { chapterSource, storyAuthorHandle } from "@/lib/chapter-author";
import RevisePanel from "./RevisePanel";
import Contents from "./Contents";
import AuthorByline from '@/app/AuthorByline';
import {
  mainBranchId,
  ApiError,
  api,
  streamProse,
  type BranchRead,
  type PlotOption,
  type Quota,
  type Story,
  type Wallet,
} from "@/lib/api";

// The first five are what the platform is built around: they drive which craft
// notes the generator retrieves, so the labels here must match the ones the
// server knows. The rest are ordinary tags and carry no behaviour.
const GENRES = [
  "kinh dị",
  "giật gân",
  "ngôn tình",
  "hành động",
  "ngoại tình",
  "trinh thám",
  "huyền bí",
  "tâm lý",
  "lãng mạn",
  "hài hước",
];


/** Development-only controls (free credit grants) are compiled out of production. */
const DEV_UI = process.env.NODE_ENV !== "production";

export default function StoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  // A fork lands here with ?branch=, so the writer opens on their own branch
  // rather than the original they just diverged from.
  const query = useSearchParams();
  const wanted = query.get("branch");
  const { user, ready } = useAuth();
  /**
   * Fork mode: the reader chose a chapter to diverge from, but no branch
   * exists yet. It is created by the first save, so leaving this page costs
   * nothing and no empty branch is left behind.
   */
  const forkFrom = query.get("forkFrom");
  const forkAt = Number(query.get("atDepth"));
  const forking = forkFrom !== null && Number.isInteger(forkAt) && forkAt >= 0;

  const [story, setStory] = useState<Story | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [read, setRead] = useState<BranchRead | null>(null);

  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needGenres, setNeedGenres] = useState(false);
  const [options, setOptions] = useState<PlotOption[] | null>(null);
  // Short by default. The writer should stay ahead of the AI, not react to it.
  const [paragraphs, setParagraphs] = useState<1 | 2 | 3>(1);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [editGenres, setEditGenres] = useState(false);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [showPricing, setShowPricing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [forkName, setForkName] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  /** Which chapter the contents list has opened for editing. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmBranch, setConfirmBranch] = useState<string | null>(null);
  /** Shown beside the branch chips. The page-level error box is far enough
   * down that a refusal up here read as nothing happening. */
  const [branchError, setBranchError] = useState<string | null>(null);

  // The composer is a rich editor now; this is its handle (focus, clear,
  // and the AI writing into it), and `draftDoc` is what it holds.
  const editorRef = useRef<RichEditorHandle>(null);
  const [draftDoc, setDraftDoc] = useState<PMDoc | null>(null);

  const loadStory = useCallback(async () => {
    const s = await api.getStory(id, true);
    setStory(s);
    setBranchId(
      (b) =>
        b ??
        (forking
          ? forkFrom
          : wanted && s.branches.some((x) => x.id === wanted)
            ? wanted
            : (mainBranchId(s) ?? null)),
    );
  }, [id, wanted, forking, forkFrom]);

  useEffect(() => {
    loadStory().catch((e: Error) => setError(e.message));
    api
      .quota()
      .then(setQuota)
      .catch(() => {});
    api
      .wallet()
      .then(setWallet)
      .catch(() => {});
    api.recordView(id).catch(() => {});
  }, [loadStory, id]);

  useEffect(() => {
    if (!branchId) return;
    api
      .readBranch(branchId, true)
      .then(setRead)
      .catch((e: Error) => setError(e.message));
  }, [branchId]);

  async function refresh() {
    await loadStory();
    if (branchId) setRead(await api.readBranch(branchId, true));
  }

  // -------------------------------------------------------------------------

  async function commit(authorType: "HUMAN") {
    if (!branchId || !draft.trim()) return;
    setBusy("commit");
    setError(null);
    try {
      if (forking) {
        // The branch and its first chapter are created together, so this is
        // the moment the fork actually becomes a thing.
        const branch = await api.fork(forkFrom!, {
          atDepth: forkAt,
          name: forkName.trim() || `nhánh từ chương ${forkAt + 2}`,
          textPlain: draft.trim(),
          content: draftDoc ?? textToDoc(draft),
          authorType,
        });
        editorRef.current?.clear();
        window.location.href = `/stories/${id}?branch=${branch.id}`;
        return;
      }

      await api.commit(branchId, {
        textPlain: draft.trim(),
        content: draftDoc ?? textToDoc(draft),
        authorType,
      });
      setDraft("");
      editorRef.current?.clear();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runStream(path: string, label: string) {
    setBusy(label);
    setError(null);
    setNeedGenres(false);
    setPaywall(null);
    const before = draft.trim() ? draftDoc : null;
    setDraft("");
    editorRef.current?.clear();
    let written = "";
    try {
      await streamProse(path, { paragraphs }, (chunk) => {
        written += chunk;
        editorRef.current?.setText(written);
      });
      editorRef.current?.focus();
    } catch (e) {
      // The AI wrote nothing: give the writer their own words back.
      if (!written && before) editorRef.current?.setDoc(before);
      handleAiError(e);
    } finally {
      setBusy(null);
      api
        .quota()
        .then(setQuota)
        .catch(() => {});
    }
  }

  function handleAiError(e: unknown) {
    if (e instanceof ApiError && e.code === "GENRES_REQUIRED") {
      setNeedGenres(true);
      return;
    }
    if (e instanceof ApiError && e.code === "AI_QUOTA_EXCEEDED") {
      setPaywall(e.message);
      return;
    }
    setError((e as Error).message);
  }

  async function suggest(fresh = false) {
    if (!branchId) return;
    setBusy("suggest");
    setError(null);
    setPaywall(null);
    try {
      setOptions(await api.suggest(branchId, 4, fresh));
    } catch (e) {
      handleAiError(e);
    } finally {
      setBusy(null);
      api
        .quota()
        .then(setQuota)
        .catch(() => {});
    }
  }

  /** Choosing a direction forks the branch - the story keeps both futures. */
  async function takeOption(opt: PlotOption) {
    if (!branchId || !read) return;
    setBusy("fork");
    try {
      // The opening line is the chapter, so the branch has content from the
      // moment it exists - there is no window where an empty one can be left.
      const branch = await api.fork(branchId, {
        atDepth: read.branch.depth,
        name: opt.title.slice(0, 40),
        textPlain: opt.firstLine,
        authorType: "AI",
        modelProvider: "gemini",
        modelName: "gemini-2.5-flash",
      });
      setOptions(null);
      setBranchId(branch.id);
      setDraft("");
      editorRef.current?.clear();
      await loadStory();
      editorRef.current?.focus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function unlock() {
    setBusy("unlock");
    setError(null);
    try {
      await api.unlock(id);
      if (branchId) setRead(await api.readBranch(branchId, true));
      setWallet(await api.wallet());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function setPricing(patch: {
    freeChapters?: number;
    unlockPrice?: number;
  }) {
    await api.updateStory(id, patch);
    await loadStory();
  }

  /** Back to private. Only forks can stop this. */
  async function hideBranch(id: string) {
    setBusy("branch");
    setBranchError(null);
    try {
      await api.unpublishBranch(id);
      setConfirmBranch(null);
      await refresh();
    } catch (e) {
      setBranchError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** A branch nobody reads. The API refuses the live one and any that have
   * been forked from, so failures show rather than being guessed at here. */
  async function removeBranch(id: string) {
    setBusy("branch");
    setBranchError(null);
    try {
      await api.deleteBranch(id);
      setConfirmBranch(null);
      if (branchId === id) setBranchId(mainBranchId(story!) ?? null);
      await refresh();
    } catch (e) {
      setBranchError((e as Error).message);
      setConfirmBranch(null);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("delete");
    try {
      await api.deleteStory(id);
      window.location.href = "/cua-toi";
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
      setConfirmDelete(false);
    }
  }

  async function addGenres(genres: string[]) {
    await api.updateStory(id, { genres });
    setNeedGenres(false);
    await loadStory();
  }

  /** Saves the title, or silently drops the edit if it is unchanged or empty. */
  async function saveTitle() {
    const next = titleDraft?.trim();
    setTitleDraft(null);
    if (!next || !story || next === story.title) return;

    // Optimistic: renaming should feel instant, and a failure just restores.
    const previous = story.title;
    setStory({ ...story, title: next });
    try {
      await api.updateStory(id, { title: next });
    } catch (e) {
      setStory((s) => (s ? { ...s, title: previous } : s));
      setError((e as Error).message);
    }
  }

  // -------------------------------------------------------------------------

  if (error && !story) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-12">
        <p className="font-mono text-sm text-[var(--color-son)]">
          {error}
        </p>
        <Link href="/cua-toi" className="mt-4 inline-block text-sm underline">
          ← Về trang chủ
        </Link>
      </main>
    );
  }

  if (!story || !read) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-12">
        <p className="text-sm text-[var(--color-muted)]">Đang tải…</p>
      </main>
    );
  }

  const empty = read.contributions.length === 0;

  // The live branch is frozen only once other readers have forked a public
  // story. Other branches remain editable under their existing ownership rules.
  const liveBranchId = mainBranchId(story) ?? null;
  const locked = story.visibility === "PUBLIC" && (story.forkedByOthers ?? 0) > 0;
  const frozen = locked && branchId === liveBranchId;
  // Two different kinds of ownership, which this page used to treat as one.
  //
  // The story belongs to its author: its title, genres, publishing and
  // revisions. A branch belongs to whoever wrote it - on a fork that is a
  // different person. Using story ownership for branch actions meant a fork's
  // writer could not edit or delete chapters they wrote, while the story's
  // author was offered edit and delete buttons on a stranger's branch that the
  // server then refused. The server has always checked the branch owner; the
  // page now asks the same question.
  const ownsStory = read.access.isOwner;
  // Paid chapters are switched off site-wide until there is a checkout.
  const paid = read.access.paidChapters !== false;
  const currentBranch = story.branches.find((b) => b.id === branchId);
  const ownsBranch =
    !!user &&
    (user.role === "ADMIN" || currentBranch?.owner?.handle === user.handle);
  const chaptersEditable = ownsBranch && !frozen && !forking;

  // Only what the fork will inherit. Chapters past the fork point belong to
  // the branch being left behind.
  const shown = forking
    ? read.contributions.filter((c) => c.depth <= forkAt)
    : read.contributions;
  const lastChapter = shown[shown.length - 1];
  const canAppend = chaptersEditable && lastChapter?.branchId === branchId;

  async function appendToChapter() {
    if (!canAppend || !lastChapter || !draft.trim() || busy !== null) return;
    setBusy("append");
    setError(null);
    try {
      await api.editChapter(lastChapter.id, {
        textPlain: `${lastChapter.textPlain.trimEnd()}\n\n${draft.trim()}`,
        content: concatDocs(docOf(lastChapter), draftDoc ?? textToDoc(draft)),
      });
      setDraft("");
      editorRef.current?.clear();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // Grey the AI out when it is spent, rather than letting a click fail. Writing
  // by hand stays available regardless - that is the point of the cap.
  const keepAs = user
    ? draftKey(user.id, forking ? `fork:${forkFrom}:${forkAt}` : `branch:${branchId}`)
    : null;
  const aiSpent =
    quota !== null && !quota.unlimited && quota.totalRemaining === 0;

  return (
    <div className="mx-auto flex max-w-6xl gap-10 px-6 py-10">
      {/* Sticky rail. Eight chapters is a long scroll, and the list is the
          fastest way back to the one you were working on - keeping it in view
          is the whole reason it moved out of the flow. */}
      <aside className="sticky top-6 hidden h-[calc(100vh-6rem)] w-56 shrink-0 overflow-y-auto lg:block">
        <Contents
          rail
          story={story}
          chapters={shown}
          branchId={branchId}
          editable={chaptersEditable}
          editingId={editingId}
          lockedCount={read.access.lockedCount}
          onPick={setEditingId}
        />
      </aside>

      <main className="flex min-w-0 max-w-3xl flex-1 flex-col gap-8">
        {/* ---- header ---- */}
        <div className="flex items-start gap-4 sm:gap-5">
          {(ownsStory || story.coverUrl) && (
            <div className="w-[90px] shrink-0 sm:w-[120px]">
              {ownsStory ? (
                <StoryCover story={story} onChange={(cover) => setStory((s) => s ? { ...s, ...cover } : s)} />
              ) : (
                <div className="cover aspect-[3/4]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumbUrl(story.coverUrl!)} alt={`Ảnh bìa ${story.title}`} />
                </div>
              )}
              {story.coverCredit && <a href={story.coverCredit.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block text-[10px] text-[var(--color-muted)] underline">{story.coverCredit.photographer || 'Ảnh'} / Pexels ↗</a>}
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/cua-toi"
              className="font-mono text-[12px] text-[var(--color-muted)] hover:text-[var(--color-accent)]"
            >
              ← tất cả truyện
            </Link>
            {branchId && (
              <Link
                href={`/stories/${id}/viet?branch=${branchId}`}
                className="font-mono text-[12px] text-[var(--color-accent)] hover:underline"
              >
                ✎ phòng viết chung
              </Link>
            )}
          </div>
          {titleDraft !== null ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void saveTitle();
                }
                if (e.key === "Escape") setTitleDraft(null);
              }}
              aria-label="Tên truyện"
              className="w-full rounded-md border border-[var(--color-accent)] bg-[var(--color-surface)] px-2 py-1 display text-[2.1rem] leading-[1.1] outline-none"
            />
          ) : !ownsStory ? (
            <h1 className="display text-[2.1rem] leading-[1.1]">{story.title}</h1>
          ) : (
            <button
              onClick={() => setTitleDraft(story.title)}
              title="Bấm để sửa tên"
              className="group -mx-2 flex items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-[var(--color-accent-soft)]"
            >
              <h1 className="display text-[2.1rem] leading-[1.1]">
                {story.title}
              </h1>
              <span className="font-mono text-[12px] text-[var(--color-muted)] opacity-0 transition-opacity group-hover:opacity-100">
                sửa
              </span>
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {story.genres.map((g) => (
              <span
                key={g}
                className="rounded-full bg-[var(--color-accent-soft)] px-2 py-0.5 text-[11px] text-[var(--color-accent)]"
              >
                {g}
              </span>
            ))}
            {ownsStory && (
            <button
              onClick={() => setEditGenres((v) => !v)}
              className="rounded-full border border-dashed border-[var(--color-line)] px-2 py-0.5 font-mono text-[12px] text-[var(--color-muted)] hover:border-[var(--color-accent)] hover:text-[var(--color-accent)]"
            >
              {story.genres.length ? "sửa thể loại" : "+ thể loại"}
            </button>
            )}
            <span className="font-mono text-[12px] text-[var(--color-muted)]">
              {story.wordCount} từ
            </span>
          </div>

          {editGenres && (
            <div className="flex flex-wrap gap-1.5 card p-3">
              {GENRES.map((g) => {
                const on = story.genres.includes(g);
                return (
                  <button
                    key={g}
                    onClick={() =>
                      addGenres(
                        on
                          ? story.genres.filter((x) => x !== g)
                          : [...story.genres, g],
                      )
                    }
                    className={`rounded-full border px-3 py-1 text-[13px] transition-colors ${
                      on
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]"
                        : "border-[var(--color-line)] text-[var(--color-muted)] hover:border-[var(--color-accent)]"
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        </div>
        {/* ---- branch switcher ---- */}
        {story.branches.length > 1 && (
          <div className="flex flex-col gap-2">
            <span className="label">Nhánh · {story.branches.length}</span>
            <div className="flex flex-wrap gap-2">
              {story.branches.map((b) => {
                const live = b.id === liveBranchId;
                const mine =
                  !!user &&
                  (user.role === "ADMIN" || b.owner?.handle === user.handle);
                // Someone else's branch says whose it is. A collaborator's
                // branch is already named "@handle", so the name is not
                // repeated next to itself.
                const author =
                  b.owner && b.owner.handle !== story.owner?.handle
                    ? `@${b.owner.handle}`
                    : null;
                const label = b.isRoot
                  ? "Bản chính"
                  : author && b.name === author
                    ? author
                    : b.name;
                const own = b._count?.contributions ?? 0;
                return (
                  <span
                    key={b.id}
                    className={`group/br flex items-center gap-1.5 rounded-[5px] border px-3 py-1.5 text-[13px] transition-colors ${
                      b.id === branchId
                        ? "border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]"
                        : "border-[var(--color-line)] text-[var(--color-muted)] hover:border-[var(--color-line-strong)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    <button
                      onClick={() => setBranchId(b.id)}
                      className="flex flex-col items-start gap-0.5 text-left"
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        {!b.isRoot && <span aria-hidden>⑂</span>}
                        {label}
                        {author && b.name !== author && (
                          <span className="font-normal opacity-70">
                            · {author}
                          </span>
                        )}
                        {live && (
                          <span className="flex items-center gap-1 text-[11.5px] font-normal">
                            <span className="dot dot-on" aria-hidden />
                            đang đăng
                          </span>
                        )}
                        {b.isDraft && (
                          <span className="text-[11.5px] font-normal opacity-70">
                            riêng tư
                          </span>
                        )}
                      </span>
                      {/* Where it splits from the story, and how much of it is
                          its own - the two facts that tell an author whether a
                          branch is worth opening. */}
                      {b.forkedAtDepth !== null && (
                        <span className="text-[11.5px] font-normal opacity-65">
                          rẽ sau chương {b.forkedAtDepth + 1}
                          {own > 0 && ` · +${own} chương`}
                        </span>
                      )}
                    </button>

                    {/* Offered on every branch you own, including the live one.
                      Only forks refuse, and the server is the only thing that
                      knows about those - so the reason is shown, not guessed. */}
                    {mine &&
                      (confirmBranch === b.id ? (
                        <span className="flex items-center gap-1.5 font-mono text-[12px]">
                          {!b.isDraft && (
                            <button
                              onClick={() => void hideBranch(b.id)}
                              disabled={busy !== null}
                              className="underline hover:text-[var(--color-ink)] disabled:opacity-40"
                            >
                              ẩn
                            </button>
                          )}
                          <button
                            onClick={() => void removeBranch(b.id)}
                            disabled={busy !== null}
                            className="text-[var(--color-son)] underline disabled:opacity-40"
                          >
                            {busy === "branch" ? "…" : "xoá"}
                          </button>
                          <button
                            onClick={() => setConfirmBranch(null)}
                            className="underline opacity-70"
                          >
                            huỷ
                          </button>
                        </span>
                      ) : (
                        <button
                          onClick={() => {
                            setBranchError(null);
                            setConfirmBranch(b.id);
                          }}
                          aria-label={`Xoá nhánh ${b.name}`}
                          className="font-mono text-[13px] leading-none opacity-0 transition-opacity hover:text-[var(--color-son)] focus:opacity-100 group-hover/br:opacity-100"
                        >
                          ×
                        </button>
                      ))}
                  </span>
                );
              })}
            </div>

            {branchError && (
              <p className="max-w-[60ch] text-[12px] text-[var(--color-accent)]">
                {branchError}
              </p>
            )}
          </div>
        )}

        {forking && (
          <section className="flex flex-col gap-3 rounded-lg border border-[var(--color-accent)] bg-[var(--color-accent-soft)] p-4">
            <div>
              <div className="text-[13px] font-medium">
                Nhánh mới từ chương {forkAt + 1}
              </div>
              <p className="text-[12px] text-[var(--color-muted)]">
                {forkAt + 1} chương đầu được giữ nguyên từ bản gốc. Bạn viết
                tiếp từ chương {forkAt + 2}. Nhánh chỉ được tạo khi bạn lưu —
                rời trang bây giờ thì không có gì được lưu lại.
              </p>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="font-mono text-[12px] uppercase tracking-wide text-[var(--color-muted)]">
                Tên nhánh
              </span>
              <input
                value={forkName}
                onChange={(e) => setForkName(e.target.value)}
                maxLength={80}
                placeholder={`nhánh từ chương ${forkAt + 2}`}
                className="rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-1.5 text-[14px]"
              />
            </label>
          </section>
        )}

        {/* ---- narration ---- */}
        {!empty && branchId && <AudioPlayer branchId={branchId} />}

        {/* Settings, behind a toggle.
            These were below the story, which on an eight-chapter draft meant
            scrolling past 7,500 words to reach the publish switch. Collapsed
            rather than merely moved: they are consulted occasionally, and the
            chapters are what the page is for. */}
        {read.access.isOwner && !forking && (
          <section className="flex flex-col gap-3">
            <button
              onClick={() => setShowSettings((v) => !v)}
              className="flex items-center gap-2 self-start font-mono text-[12px] uppercase tracking-widest text-[var(--color-muted)] hover:text-[var(--color-ink)]"
            >
              Cài đặt truyện {showSettings ? '▴' : '▾'}
            </button>
            {showSettings && (
              <div className="flex flex-col gap-4">
        {/* ---- writer: pricing ---- */}
        {read.access.isOwner && (
          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] text-[var(--color-muted)]">
              <span>{story.viewCount} lượt xem</span>
              {/* Pricing is offered only while the site has paid chapters
                  switched on: with no checkout, a price would only lock
                  readers out. */}
              {paid && (<>
              <span>·</span>
              <span>
                {story.unlockPrice > 0
                  ? `${story.freeChapters} chương đầu miễn phí · ${story.unlockPrice} credit`
                  : "toàn bộ miễn phí"}
              </span>
              <button
                onClick={() => setShowPricing((v) => !v)}
                className="underline hover:text-[var(--color-accent)]"
              >
                {showPricing ? "đóng" : "đặt giá"}
              </button>
              </>)}
              {(wallet?.balance ?? 0) > 0 && (
                <span className="text-[var(--color-accent)]">
                  đã kiếm {wallet?.balance} credit
                </span>
              )}
            </div>

            {paid && showPricing && (
              <div className="flex flex-col gap-3 card p-4">
                <p className="text-[13px] text-[var(--color-muted)]">
                  Truyện vẫn luôn lan truyền được: các chương đầu không bao giờ
                  bị khoá, ai cũng đọc và rẽ nhánh được. Chỉ phần sau mới tính
                  phí.
                </p>

                <label className="flex items-center gap-3 text-[13px]">
                  <span className="w-40">Số chương miễn phí</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={story.freeChapters}
                    onChange={(e) =>
                      setPricing({ freeChapters: Number(e.target.value) })
                    }
                    className="w-20 rounded-md border border-[var(--color-line)] bg-[var(--color-ground)] px-2 py-1 font-mono"
                  />
                </label>

                <label className="flex items-center gap-3 text-[13px]">
                  <span className="w-40">Giá mở khoá (credit)</span>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={story.unlockPrice}
                    onChange={(e) =>
                      setPricing({ unlockPrice: Number(e.target.value) })
                    }
                    className="w-20 rounded-md border border-[var(--color-line)] bg-[var(--color-ground)] px-2 py-1 font-mono"
                  />
                  <span className="font-mono text-[12px] text-[var(--color-muted)]">
                    0 = miễn phí hoàn toàn
                  </span>
                </label>

                {story.unlockPrice > 0 && (
                  <p className="font-mono text-[12px] text-[var(--color-muted)]">
                    bạn nhận {Math.round((story.unlockPrice * 70) / 100)} credit
                    mỗi lượt mở khoá (70%)
                  </p>
                )}
              </div>
            )}
          </section>
        )}
        {read.access.isOwner && !forking && (
          <PublishPanel story={story} onChange={loadStory} />
        )}
        {read.access.isOwner && !forking && (
          <RevisePanel
            story={story}
            branchId={branchId}
            onBranch={setBranchId}
            onChange={refresh}
          />
        )}
        {/* Its own block rather than a link among the pricing controls, where it
          was both hard to find and one slip away from an accidental click. */}
        {read.access.isOwner && !forking && (
          <section className="flex flex-col gap-3 rounded-lg border border-[color-mix(in_oklab,var(--color-son)_38%,transparent)] bg-[var(--color-surface)] p-4">
            <div>
              <div className="text-[13px] font-medium">Xoá truyện</div>
              <p className="text-[12px] text-[var(--color-muted)]">
                Xoá cả {story.contributionCount} chương, mọi nhánh và giọng đọc.
                Không khôi phục được.
              </p>
              {locked && (
                <p className="text-[12px] text-[var(--color-muted)]">
                  Đã có người rẽ nhánh nên không xoá được truyện.
                </p>
              )}
            </div>

            {confirmDelete ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[13px] text-[var(--color-son)]">
                  Chắc chắn xoá “{story.title}”?
                </span>
                <button
                  onClick={remove}
                  disabled={busy !== null || locked}
                  className="rounded-md bg-[var(--color-son)] px-3 py-1.5 font-mono text-[12px] text-white disabled:opacity-40"
                >
                  {busy === "delete" ? "đang xoá…" : "xoá vĩnh viễn"}
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="font-mono text-[12px] text-[var(--color-muted)] underline"
                >
                  huỷ
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmDelete(true)}
                disabled={locked}
                className="self-start rounded-md border border-[color-mix(in_oklab,var(--color-son)_55%,transparent)] px-3 py-1.5 font-mono text-[12px] text-[var(--color-son)] transition-colors hover:bg-[var(--color-son)] hover:text-white disabled:opacity-40 dark:text-[var(--color-son)]"
              >
                xoá truyện
              </button>
            )}
          </section>
        )}
              </div>
            )}
          </section>
        )}

        {/* ---- contents, inline on narrow screens ---- */}
        {frozen && (
          <p className="text-[12px] text-[var(--color-muted)]">
            Đã có {story.forkedByOthers} người đọc rẽ nhánh từ truyện này, nên các
            chương không sửa hay xoá trực tiếp được nữa. Muốn sửa, hãy tạo bản sửa.
          </p>
        )}
        <div className="lg:hidden">
          <Contents
            story={story}
            chapters={shown}
            branchId={branchId}
            editable={chaptersEditable}
            editingId={editingId}
            lockedCount={read.access.lockedCount}
            onPick={setEditingId}
          />
        </div>

        {/* ---- the story ---- */}
        <article className="flex flex-col gap-5">
          {empty && (
            <p className="text-sm text-[var(--color-muted)]">
              Chưa có gì. Viết đoạn đầu tiên, hoặc để AI mở đầu giúp bạn.
            </p>
          )}
          {shown.map((c, i) => (
            <Chapter
              key={c.id}
              chapter={c}
              source={chapterSource(story, c.branchId)}
              inherited={c.branchId !== branchId}
              isLast={i === shown.length - 1}
              // The fork's only chapter of its own: deleting it deletes the
              // fork, and the confirmation has to say so.
              onlyOfBranch={
                !currentBranch?.isRoot &&
                shown.filter((x) => x.branchId === branchId).length === 1 &&
                c.branchId === branchId
              }
              canEdit={chaptersEditable}
              editing={editingId === c.id}
              onOpen={() => setEditingId(c.id)}
              onClose={() => setEditingId(null)}
              onChange={refresh}
            />
          ))}
        </article>

        {/* ---- locked chapters ---- */}
        {read.access.lockedCount > 0 && (
          <section className="flex flex-col gap-3 rounded-lg border border-[var(--color-accent-line)] bg-[var(--color-surface)] p-4">
            <div className="flex flex-col gap-1">
              <span className="font-medium">
                Còn {read.access.lockedCount} chương nữa
              </span>
              <span className="text-[13px] text-[var(--color-muted)]">
                {read.access.freeChapters} chương đầu luôn miễn phí. Mở khoá để
                đọc tiếp và rẽ nhánh từ bất kỳ chương nào.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={unlock}
                disabled={busy !== null}
                className="rounded-md bg-[var(--color-accent)] px-3.5 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                {busy === "unlock"
                  ? "Đang mở khoá…"
                  : `Mở khoá · ${read.access.unlockPrice} credit`}
              </button>
              <span className="font-mono text-[12px] text-[var(--color-muted)]">
                bạn có {wallet?.readCredits ?? 0} credit
              </span>
              {/* Development builds only: these call the free-credit grant,
                  which must be switched off in production - so in production
                  they would be buttons that always fail. */}
              {DEV_UI && (wallet?.readCredits ?? 0) < read.access.unlockPrice && (
                <button
                  onClick={async () => setWallet(await api.buyReadCredits(20))}
                  className="rounded-md border border-[var(--color-line)] px-3 py-1.5 font-mono text-[12px] hover:border-[var(--color-accent)]"
                >
                  nạp 20 · dev
                </button>
              )}
            </div>
          </section>
        )}

        {/* ---- plot options ---- */}
        {options && (
          <section className="flex flex-col gap-3 rounded-lg border border-[var(--color-accent)] bg-[var(--color-surface)] p-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[12px] uppercase tracking-widest text-[var(--color-accent)]">
                Chọn hướng đi · mỗi lựa chọn tạo một nhánh mới
              </span>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => suggest(true)}
                  disabled={busy !== null || aiSpent}
                  title="Hỏi AI lại từ đầu. Dùng 1 lượt AI."
                  className="font-mono text-[12px] text-[var(--color-accent)] hover:underline disabled:opacity-40"
                >
                  {busy === "suggest" ? "đang nghĩ…" : "ý khác (1 lượt)"}
                </button>
                <button
                  onClick={() => setOptions(null)}
                  className="font-mono text-[12px] text-[var(--color-muted)] hover:underline"
                >
                  đóng
                </button>
              </div>
            </div>
            <div className="grid gap-2.5">
              {options.map((o) => (
                <button
                  key={o.id}
                  onClick={() => takeOption(o)}
                  disabled={busy !== null}
                  className="flex flex-col gap-1.5 rounded-md border border-[var(--color-line)] p-3 text-left transition-colors hover:border-[var(--color-accent)] disabled:opacity-50"
                >
                  <span className="font-medium">{o.title}</span>
                  <span className="font-mono text-[12px] uppercase tracking-wide text-[var(--color-muted)]">
                    {o.tone}
                  </span>
                  <span className="text-[13px] text-[var(--color-muted)]">
                    {o.pitch}
                  </span>
                  <span className="font-serif text-[13px] italic opacity-80">
                    “{o.firstLine}”
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* ---- paywall ---- */}
        {paywall && (
          <section className="flex flex-col gap-3 rounded-lg border border-[var(--color-accent-line)] bg-[var(--color-surface)] p-4">
            <div className="flex flex-col gap-1">
              <span className="font-medium">{paywall}</span>
              <span className="text-[13px] text-[var(--color-muted)]">
                Viết tiếp bằng tay thì không giới hạn — và thường ra truyện hay
                hơn. Lượt AI sẽ được cấp lại lúc nửa đêm.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => {
                  setPaywall(null);
                  editorRef.current?.focus();
                }}
                className="btn btn-primary"
              >
                Tự viết tiếp
              </button>
              {!user?.premium && (
                <a href="/premium" className="btn btn-ghost">
                  Lên Premium · nhiều lượt AI hơn
                </a>
              )}
              {DEV_UI && (
              <button
                onClick={async () => {
                  setQuota(await api.grantCredits(10));
                  setPaywall(null);
                }}
                className="rounded-md border border-[var(--color-accent-line)] px-3.5 py-2 text-sm text-[var(--color-accent)]"
              >
                Mua 10 lượt · dev
              </button>
              )}
            </div>
          </section>
        )}

        {/* ---- genre gate ---- */}
        {needGenres && (
          <section className="flex flex-col gap-2.5 rounded-lg border border-[var(--color-accent-line)] bg-[var(--color-surface)] p-4">
            <span className="text-sm">
              Chọn ít nhất một thể loại để AI biết viết theo hướng nào.
            </span>
            <div className="flex flex-wrap gap-1.5">
              {GENRES.map((g) => (
                <button
                  key={g}
                  onClick={() => addGenres([...story.genres, g])}
                  className="rounded-full border border-[var(--color-line)] px-3 py-1 text-[13px] text-[var(--color-muted)] hover:border-[var(--color-accent)]"
                >
                  {g}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* ---- composer ---- */}
        {/* Offered on a branch you can write to, or while starting a fork of
            your own. On anyone else's branch the box used to be there anyway,
            and its button posted a chapter onto their branch - which the
            server now refuses, so the honest offer is the one that works. */}
        {ready && (ownsBranch || forking) ? (
        <section className="flex flex-col gap-3">
          <DraftBox
            key={keepAs ?? "none"}
            keepAs={keepAs}
            ref={editorRef}
            placeholder="Viết tiếp câu chuyện…"
            onChange={(doc, text) => {
              setDraftDoc(doc);
              setDraft(text);
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => commit("HUMAN")}
              disabled={!draft.trim() || busy !== null}
              className="btn btn-primary"
            >
              Tạo chương mới
            </button>

            {canAppend && (
              <button
                onClick={appendToChapter}
                disabled={!draft.trim() || busy !== null}
                className="btn btn-ghost"
              >
                Lưu
              </button>
            )}

            <span className="mx-1 h-5 w-px bg-[var(--color-line)]" />

            {/* How much the AI writes per turn. Short keeps the writer in charge. */}
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[12px] uppercase tracking-widest text-[var(--color-muted)]">
                đoạn
              </span>
              <div className="flex overflow-hidden rounded-md border border-[var(--color-line)]">
                {([1, 2, 3] as const).map((n) => (
                  <button
                    key={n}
                    onClick={() => setParagraphs(n)}
                    aria-pressed={paragraphs === n}
                    className={`px-2.5 py-1.5 font-mono text-[12px] transition-colors ${
                      paragraphs === n
                        ? "bg-[var(--color-accent)] text-[var(--color-on-accent)]"
                        : "text-[var(--color-muted)] hover:bg-[var(--color-accent-soft)]"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {empty ? (
              <button
                onClick={() => runStream(`/ai/stories/${id}/seed`, "seed")}
                disabled={busy !== null || aiSpent}
                className="rounded-md border border-[var(--color-accent)] px-3.5 py-2 text-sm text-[var(--color-accent)] disabled:opacity-40"
              >
                {busy === "seed" ? "AI đang viết…" : "✦ AI viết mở đầu"}
              </button>
            ) : (
              <>
                <button
                  onClick={() =>
                    runStream(`/ai/branches/${branchId}/continue`, "continue")
                  }
                  disabled={busy !== null || aiSpent}
                  className="rounded-md border border-[var(--color-accent)] px-3.5 py-2 text-sm text-[var(--color-accent)] disabled:opacity-40"
                >
                  {busy === "continue" ? "AI đang viết…" : "✦ AI viết tiếp"}
                </button>
                <button
                  onClick={() => suggest()}
                  disabled={busy !== null || aiSpent}
                  className="rounded-md border border-[var(--color-line)] px-3.5 py-2 text-sm hover:border-[var(--color-accent)] disabled:opacity-40"
                >
                  {busy === "suggest" ? "Đang nghĩ…" : "Bí ý tưởng?"}
                </button>
              </>
            )}
          </div>

          <p className="text-[12px] text-[var(--color-faint)]">
            Lưu: viết nối vào cuối chương hiện tại. Tạo chương mới: đăng thành chương tiếp theo.
          </p>

          {error && (
            <p className="font-mono text-[13px] text-[var(--color-son)]">
              {error}
            </p>
          )}

          {quota && (
            <p className="font-mono text-[12px] text-[var(--color-muted)]">
              {quota.unlimited ? (
                <>khoá riêng · không giới hạn lượt AI</>
              ) : (
                <>
                  <span
                    className={
                      quota.totalRemaining === 0
                        ? "text-[var(--color-accent)]"
                        : "text-[var(--color-accent)]"
                    }
                  >
                    {quota.totalRemaining}
                  </span>{" "}
                  lượt AI còn lại hôm nay
                  {quota.creditsRemaining > 0 && (
                    <> · {quota.creditsRemaining} lượt đã mua</>
                  )}
                  {" · "}
                  {quota.usedToday}/{quota.dailyLimit} đã dùng
                </>
              )}
            </p>
          )}
        </section>
        ) : (
          <section className="card flex flex-col items-start gap-3 p-5">
            <span className="label">⑂ Viết theo hướng của bạn</span>
            <p className="max-w-[56ch] text-[14px] leading-relaxed text-[var(--color-muted)]">
              {currentBranch?.owner
                ? <>Đây là {currentBranch.isRoot ? "truyện" : "nhánh"} của <AuthorByline source={currentBranch.isRoot ? story.textSource : null} handle={(currentBranch.isRoot ? storyAuthorHandle(story) : currentBranch.owner.handle) ?? currentBranch.owner.handle} className="text-[var(--color-ink)]" />, nên bạn không viết thêm vào đây được. </>
                : null}
              Rẽ nhánh từ chương cuối để viết tiếp theo cách của bạn. Bản này giữ nguyên.
            </p>
            {user ? (
              <Link
                href={`/stories/${id}?forkFrom=${branchId}&atDepth=${read.branch.depth}`}
                className="btn btn-primary"
              >
                <span aria-hidden>⑂</span> Rẽ nhánh và viết tiếp
              </Link>
            ) : (
              <span className="text-[13px] text-[var(--color-faint)]">Đăng nhập để rẽ nhánh.</span>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
