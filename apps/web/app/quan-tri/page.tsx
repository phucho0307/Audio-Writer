'use client';

import { useEffect, useState } from 'react';
import { api, type AdminFeedback, type AdminOnline, type AdminStats, type AdminVisitors, type AdminWriting, type OnlineUser } from '@/lib/api';
import { useAuth } from '@/lib/useAuth';

/**
 * Is anyone using the site? The trial deployment becomes a paid one at
 * a hundred returning visitors, so that number leads; the rest says where the
 * activity is.
 *
 * Not linked from anywhere. Anyone but an admin gets a plain "not found".
 */
export default function AdminPage() {
  const { user, ready } = useAuth();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!ready || user?.role !== 'ADMIN') return;
    api.adminStats().then(setStats, () => setFailed(true));
  }, [ready, user]);

  if (!ready) return null;
  if (user?.role !== 'ADMIN' || failed) {
    return <p className="py-16 text-center text-[var(--color-muted)]">Không tìm thấy trang.</p>;
  }
  if (!stats) return <p className="py-16 text-center text-[var(--color-muted)]">Đang tải…</p>;

  const pct = Math.min(100, Math.round((stats.returning / stats.goal) * 100));
  const reached = stats.returning >= stats.goal;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="display text-3xl">Quản trị</h1>
        <p className="text-[13px] text-[var(--color-muted)]">Không tính tài khoản admin và tài khoản mẫu.</p>
      </header>

      <OnlineNow />

      <Visitors />

      <section className="card flex flex-col gap-3 p-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[14px] font-medium">Tổng số người quay lại</h2>
          <span className="text-[12.5px] text-[var(--color-muted)]">mục tiêu {stats.goal}</span>
        </div>
        <p className="display text-5xl tabular-nums">
          {stats.returning}
          <span className="text-2xl text-[var(--color-muted)]"> / {stats.goal}</span>
        </p>
        <div className="h-2 overflow-hidden rounded-full bg-[var(--color-line)]" role="progressbar" aria-valuenow={stats.returning} aria-valuemin={0} aria-valuemax={stats.goal} aria-label="Tiến độ tới mục tiêu">
          <div className="h-full rounded-full bg-[var(--color-accent)] transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-[12.5px] leading-relaxed text-[var(--color-muted)]">
          {reached
            ? 'Đã đạt mục tiêu: đến lúc chuyển sang máy chủ trả phí.'
            : 'Từ trước tới nay, cả khách chưa đăng nhập: ai đã tắt trang rồi mở lại ít nhất một lần.'}
        </p>
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Tài khoản" value={stats.users} note={`+${stats.newWeek} tuần này`} />
        <Stat label="Đã xác minh email" value={stats.verified} />
        <Stat label="Hoạt động hôm nay" value={stats.active.day} />
        <Stat label="Hoạt động 7 ngày" value={stats.active.week} note={`${stats.active.month} trong 30 ngày`} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[14px] font-medium">7 ngày qua</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Người nghe/đọc" value={stats.week.listeners} />
          <Stat label="Bình luận" value={stats.week.comments} />
          <Stat label="Lượt theo dõi" value={stats.week.follows} />
          <Stat label="Lượt chấm điểm" value={stats.week.ratings} />
        </div>
      </section>

      <Writing />

      <section className="flex flex-col gap-3">
        <h2 className="text-[14px] font-medium">Đăng ký gần đây</h2>
        {stats.signups.length === 0 ? (
          <p className="text-[13px] text-[var(--color-muted)]">Chưa có ai.</p>
        ) : (
          <ul className="card divide-y divide-[var(--color-line)]">
            {stats.signups.map((u) => (
              <li key={u.handle} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                <span className="min-w-0 truncate">
                  {u.displayName} <span className="text-[var(--color-muted)]">@{u.handle}</span>
                </span>
                <time className="flex-none tabular-nums text-[var(--color-muted)]" dateTime={u.createdAt}>
                  {new Date(u.createdAt).toLocaleDateString('vi-VN')}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FeedbackList />

    </div>
  );
}

const VN = { timeZone: 'Asia/Ho_Chi_Minh' } as const;
const clock = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { ...VN, hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { ...VN, weekday: 'short', day: 'numeric', month: 'numeric' });
function span(from: string, to: string): string {
  const s = Math.round((Date.parse(to) - Date.parse(from)) / 1000);
  // Nothing after the first beat: all that is known is that they left early.
  if (s === 0) return 'dưới 1 phút';
  if (s < 60) return `${s} giây`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60 ? `${m % 60} phút` : ''}`.trim();
}
/** A page beats every minute; two missed and it is taken as closed. */
const stillOpen = (lastSeen: string) => Date.now() - Date.parse(lastSeen) < 2 * 60_000;
const RANGES = [
  { days: 1, label: 'Hôm nay' },
  { days: 7, label: '7 ngày' },
  { days: 31, label: '31 ngày' },
];

/**
 * Who is here now and when people came before: accounts by name, guests by
 * the start of the random id their browser keeps ("Khách #3FA2"), so one
 * guest's visits can be followed without knowing who they are. Refreshes
 * every minute.
 */
function OnlineNow() {
  const [data, setData] = useState<AdminOnline | null>(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState(1);
  const [only, setOnly] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api.adminOnline().then((d) => { setData(d); setFailed(false); }, () => setFailed(true));
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  if (failed && !data) return <p className="text-[13px] text-[var(--color-son)]">Không tải được ai đang online.</p>;
  if (!data) return null;

  const listed = [...data.members, ...(data.guestList ?? [])].sort((a, b) => Number(stillOpen(b.lastSeen)) - Number(stillOpen(a.lastSeen)));
  const openNow = listed.filter((m) => stillOpen(m.lastSeen)).length;

  // Midnight in Vietnam (UTC+7 all year), whatever the browser's own zone.
  const vnToday = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const from = range === 1 ? Date.parse(`${vnToday}T00:00:00+07:00`) : Date.now() - range * 86_400_000;
  const rows = data.history.filter((v) => Date.parse(v.endedAt) >= from && (!only || v.user.handle === only));
  const name = (u: OnlineUser) => (
    <button type="button" onClick={() => setOnly(only === u.handle ? null : u.handle)} className="min-w-0 truncate text-left hover:underline">
      {u.guest ? <span className="text-[var(--color-muted)]">{u.displayName}</span> : <>{u.displayName} <span className="text-[var(--color-muted)]">@{u.handle}</span></>}
      {u.admin && <span className="ml-1 text-[11px] text-[var(--color-faint)]">admin</span>}
    </button>
  );

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[14px] font-medium">Đang online</h2>
        <span className="text-[12.5px] text-[var(--color-muted)]">
          {openNow} đang mở web · {listed.length - openNow} vừa rời
        </span>
      </div>
      {listed.length === 0 ? (
        <p className="text-[13px] text-[var(--color-muted)]">Không ai đang mở web.</p>
      ) : (
        <ul className="card max-h-[360px] divide-y divide-[var(--color-line)] overflow-auto">
          {listed.map((m) => (
            <li key={m.user.handle} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
              {name(m.user)}
              <span className="flex-none text-right text-[12px] tabular-nums text-[var(--color-muted)]">
                vào lúc {clock(m.since)} · {stillOpen(m.lastSeen) ? <span className="text-[var(--color-accent)]">đang mở</span> : `rời lúc ${clock(m.lastSeen)}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-[14px] font-medium">
          Lịch sử online{only && <> của {only.startsWith('khach-') ? `Khách #${only.slice(6).toUpperCase()}` : `@${only}`} <button type="button" onClick={() => setOnly(null)} className="text-[12.5px] font-normal text-[var(--color-accent)] hover:underline">bỏ lọc</button></>}
        </h2>
        <div className="flex gap-1.5">
          {RANGES.map((r) => (
            <button key={r.days} type="button" onClick={() => setRange(r.days)} aria-pressed={range === r.days} className={`chip ${range === r.days ? 'chip-on' : ''}`}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-[13px] text-[var(--color-muted)]">Chưa có ai trong khoảng này.</p>
      ) : (
        <div className="card max-h-[480px] overflow-auto">
          <table className="w-full min-w-[480px] text-[13px]">
            <thead className="sticky top-0 bg-[var(--color-surface)] text-left text-[12px] text-[var(--color-muted)]">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-normal">Người dùng</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Ngày</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Giờ</th>
                <th scope="col" className="px-4 py-2.5 text-right font-normal">Bao lâu</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((v) => (
                <tr key={`${v.user.handle}-${v.startedAt}`} className="border-t border-[var(--color-line)]">
                  <td className="max-w-[220px] px-4 py-2">{name(v.user)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-[var(--color-muted)]">{day(v.startedAt)}</td>
                  <td className="whitespace-nowrap px-4 py-2">
                    {clock(v.startedAt)}–{v.now && stillOpen(v.endedAt) ? <span className="text-[var(--color-accent)]">nay</span> : clock(v.endedAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right text-[var(--color-muted)]">{span(v.startedAt, v.endedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[12.5px] text-[var(--color-muted)]">
        Giờ Việt Nam. Người vừa rời còn nằm trong “Đang online” thêm 15 phút; quay lại trong lúc đó thì tính chung một lượt. Khách chưa đăng nhập mang tên theo mã ngẫu nhiên của trình duyệt (cùng trình duyệt thì cùng mã). Bấm tên để chỉ xem người đó.
      </p>
    </section>
  );
}

const PERIODS: { key: keyof AdminVisitors; label: string }[] = [
  { key: 'today', label: 'Hôm nay' },
  { key: 'week', label: '7 ngày' },
  { key: 'month', label: '30 ngày' },
  { key: 'all', label: 'Từ trước tới nay' },
];
const GROUPS = [
  { key: 'guests', label: 'Chưa đăng nhập' },
  { key: 'members', label: 'Đã đăng nhập' },
  { key: 'total', label: 'Tổng' },
] as const;

/** How many people have been here. The server shows it to the owner's address only. */
function Visitors() {
  const [data, setData] = useState<AdminVisitors | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.adminVisitors().then(setData, () => setFailed(true));
  }, []);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[14px] font-medium">Số người đã vào web</h2>
      {failed && <p className="text-[13px] text-[var(--color-son)]">Không xem được. Kiểm tra ADMIN_EMAIL trong .env của máy chủ.</p>}
      {data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[460px] text-right text-[13px] tabular-nums">
            <thead className="text-[12px] text-[var(--color-muted)]">
              <tr>
                <th className="px-4 py-2.5" />
                {PERIODS.map((p) => <th key={p.key} scope="col" className="px-4 py-2.5 font-normal">{p.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {GROUPS.map((g) => (
                <tr key={g.key} className={`border-t border-[var(--color-line)] ${g.key === 'total' ? 'font-semibold' : ''}`}>
                  <th scope="row" className="px-4 py-2.5 text-left font-[inherit]">{g.label}</th>
                  {PERIODS.map((p) => <td key={p.key} className="px-4 py-2.5">{data[p.key][g.key].toLocaleString('vi-VN')}</td>)}
                </tr>
              ))}
              <tr className="border-t border-[var(--color-line)]">
                <th scope="colgroup" colSpan={PERIODS.length + 1} className="px-4 pb-1.5 pt-4 text-left text-[12px] font-normal text-[var(--color-muted)]">
                  Trong đó đã quay lại
                </th>
              </tr>
              {GROUPS.map((g) => (
                <tr key={`back-${g.key}`} className={`border-t border-[var(--color-line)] ${g.key === 'total' ? 'font-semibold' : ''}`}>
                  <th scope="row" className="px-4 py-2.5 text-left font-[inherit]">{g.label}</th>
                  {PERIODS.map((p) => <td key={p.key} className="px-4 py-2.5">{data[p.key].back[g.key].toLocaleString('vi-VN')}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[12.5px] text-[var(--color-muted)]">
        Mỗi người tính một lần, khi đã chạm vào trang hoặc ở lại 10 giây (từ 14/12/2026). Đã trừ 370 robot của những ngày trước đó. Khách chưa đăng nhập đếm theo trình duyệt, từ ngày 2/12/2026. Quay lại: đã đóng web rồi mở lại ít nhất một lần.
      </p>
    </section>
  );
}

/** Who is writing stories or branching off someone's. Never the text itself. */
function Writing() {
  const [data, setData] = useState<AdminWriting | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.adminWriting().then(setData, () => setFailed(true));
  }, []);

  if (failed) return <p className="text-[13px] text-[var(--color-son)]">Không tải được phần truyện người dùng viết.</p>;
  if (!data) return null;

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[14px] font-medium">Người dùng viết truyện và rẽ nhánh</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Truyện đã tạo" value={data.stories} note={`+${data.newStories} trong 7 ngày · ${data.published} đã đăng`} />
        <Stat label="Người đã viết chương" value={data.writers} />
        <Stat label="Chương đã viết" value={data.chapters} note={`+${data.newChapters} trong 7 ngày`} />
        <Stat label="Nhánh rẽ" value={data.forks} note={`+${data.newForks} trong 7 ngày`} />
      </div>

      <h3 className="text-[13px] font-medium">Truyện mới cập nhật</h3>
      {data.recent.length === 0 ? (
        <p className="text-[13px] text-[var(--color-muted)]">Chưa ai tạo truyện.</p>
      ) : (
        <ul className="card max-h-[420px] divide-y divide-[var(--color-line)] overflow-y-auto">
          {data.recent.map((s) => (
            <WritingRow key={s.id} title={s.title} href={`/doc/${s.id}`} hidden={!s.visible} owner={s.owner} at={s.updatedAt}>
              {s.contributionCount === 0
                ? 'Chưa có chương'
                : `${s.contributionCount} chương · ${s.wordCount.toLocaleString('vi-VN')} chữ`}
            </WritingRow>
          ))}
        </ul>
      )}

      <h3 className="text-[13px] font-medium">Nhánh rẽ mới</h3>
      {data.recentForks.length === 0 ? (
        <p className="text-[13px] text-[var(--color-muted)]">Chưa ai rẽ nhánh.</p>
      ) : (
        <ul className="card max-h-[420px] divide-y divide-[var(--color-line)] overflow-y-auto">
          {data.recentForks.map((b) => (
            <WritingRow
              key={b.id}
              title={`${b.name}, từ truyện ${b.story.title}`}
              href={`/doc/${b.story.id}/${(b.forkedAtDepth ?? 0) + 2}?branch=${b.id}`}
              hidden={!b.visible}
              owner={b.owner}
              at={b.createdAt}
            >
              {`Rẽ sau chương ${(b.forkedAtDepth ?? 0) + 1} · ${b.chapters} chương`}
            </WritingRow>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One story or branch, linked to its reading page. Admins may open private ones too. */
function WritingRow({
  title,
  href,
  hidden,
  owner,
  at,
  children,
}: {
  title: string;
  href: string;
  hidden: boolean;
  owner: { handle: string; displayName: string };
  at: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex flex-col gap-0.5 px-4 py-2.5 text-[13px]">
      <div className="flex items-baseline justify-between gap-3">
        <a href={href} className="min-w-0 truncate font-medium text-[var(--color-accent)] underline underline-offset-2">{title}</a>
        <time className="flex-none tabular-nums text-[var(--color-muted)]" dateTime={at}>
          {new Date(at).toLocaleDateString('vi-VN')}
        </time>
      </div>
      <p className="break-words text-[12px] text-[var(--color-muted)]">
        {owner.displayName} <a href={`/u/${owner.handle}`} className="underline underline-offset-2">@{owner.handle}</a> · {children}{hidden && ' · Riêng tư'}
      </p>
    </li>
  );
}

const KIND: Record<AdminFeedback['kind'], string> = { BUG: 'Lỗi', IDEA: 'Ý tưởng', OTHER: 'Khác', STORY: 'Tâm sự người nghe gửi' };

/** What people sent through Góp ý. Unread first; ticking one moves it down. */
function FeedbackList() {
  const [rows, setRows] = useState<AdminFeedback[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => api.adminFeedback().then(setRows, () => setFailed(true));
  useEffect(() => {
    void load();
  }, []);

  const open = rows?.filter((r) => !r.doneAt).length ?? 0;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[14px] font-medium">Góp ý{open > 0 && ` (${open} chưa xử lý)`}</h2>
      {failed && <p className="text-[13px] text-[var(--color-son)]">Không tải được góp ý.</p>}
      {rows?.length === 0 && <p className="text-[13px] text-[var(--color-muted)]">Chưa có góp ý nào.</p>}
      {rows && rows.length > 0 && (
        <ul className="card max-h-[520px] divide-y divide-[var(--color-line)] overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className={`flex flex-col gap-1.5 px-4 py-3 text-[13px] ${r.doneAt ? 'opacity-50' : ''}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--color-muted)]">
                <span className="font-medium text-[var(--color-accent)]">{KIND[r.kind]}</span>
                <span className="break-all">{r.user ? `@${r.user.handle} · ${r.user.email}` : r.contact ?? 'Khách'}</span>
                <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString('vi-VN')}</time>
                {r.page && <a href={r.page} className="break-all underline underline-offset-2">{r.page}</a>}
                <button
                  onClick={() => void api.adminFeedbackDone(r.id).then(load, () => setFailed(true))}
                  className="ml-auto text-[var(--color-accent)] hover:underline"
                >
                  {r.doneAt ? 'Mở lại' : 'Xong'}
                </button>
              </div>
              <p className="whitespace-pre-wrap break-words leading-relaxed">{r.body}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="card flex flex-col gap-1 p-4">
      <span className="text-[12px] text-[var(--color-muted)]">{label}</span>
      <span className="display text-2xl tabular-nums">{value}</span>
      {note && <span className="text-[11.5px] text-[var(--color-muted)]">{note}</span>}
    </div>
  );
}
