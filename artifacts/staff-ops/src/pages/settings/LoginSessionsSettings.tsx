import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, MonitorSmartphone, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorBlock, LoadingBlock } from '@/components/ui-primitives';
import {
  getListLoginSessionsQueryKey,
  useListLoginSessions,
  type ListLoginSessionsParams,
  type LoginSessionRecord,
} from '@workspace/api-client-react';
import { userRoleLabels } from './UserForm';

const fmt = new Intl.DateTimeFormat('mn-MN', { timeZone: 'Asia/Ulaanbaatar', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const formatTime = (value: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : fmt.format(d);
};

const statusMeta: Record<LoginSessionRecord['status'], { label: string; cls: string }> = {
  active: { label: 'Нэвтэрсэн хэвээр', cls: 'bg-primary/12 text-primary border-primary/30' },
  logged_out: { label: 'Гарсан', cls: 'bg-secondary text-secondary-foreground border-border' },
  expired: { label: 'Хугацаа дууссан', cls: 'bg-accent/25 text-accent-foreground border-accent/50' },
  revoked: { label: 'Хүчингүй болгосон', cls: 'bg-destructive/10 text-destructive border-destructive/30' },
};

function location(s: LoginSessionRecord) {
  const parts = [s.city, s.country].filter(Boolean);
  return parts.length ? `${parts.join(', ')} (ойролцоо)` : 'Байршил тодорхойгүй';
}

export function LoginSessionsSettings() {
  const [page, setPage] = useState(1);
  const [role, setRole] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [search, setSearch] = useState('');
  const [username, setUsername] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => { setUsername(search.trim().slice(0, 80)); setPage(1); }, 350);
    return () => window.clearTimeout(t);
  }, [search]);

  const params: ListLoginSessionsParams = {
    page,
    ...(role ? { role: role as ListLoginSessionsParams['role'] } : {}),
    ...(status ? { status: status as ListLoginSessionsParams['status'] } : {}),
    ...(username ? { username } : {}),
  };
  const q = useListLoginSessions(params, { query: { queryKey: getListLoginSessionsQueryKey(params), refetchInterval: 30_000, refetchOnMount: 'always' } });
  const data = q.data;
  const pageSize = data?.pageSize || 25;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;
  const selectCls = 'h-9 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary';

  return <section className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="section-login-sessions">
    <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div><h2 className="text-base font-bold">Нэвтрэлтийн хяналт</h2><p className="mt-1 text-xs text-muted-foreground">Хэн, хэзээ, ямар төхөөрөмжөөс нэвтэрснийг харуулна. 30 секунд тутам шинэчлэгдэнэ.</p></div>
      <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching} data-testid="button-refresh-login-sessions"><RefreshCw className={`size-4 ${q.isFetching ? 'animate-spin' : ''}`} />Шинэчлэх</Button>
    </div>

    <details className="border-b border-border bg-secondary/40 px-5 py-3 text-xs" data-testid="text-login-sessions-help">
      <summary className="flex cursor-pointer items-center gap-2 font-semibold"><Info className="size-4 text-primary" />Төлөвийг хэрхэн ойлгох вэ</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
        <li><b className="text-foreground">Нэвтэрсэн хэвээр</b> гэдэг нь нэвтрэлт хүчинтэй байгааг хэлнэ. Хэрэглэгч яг одоо онлайн байна гэсэн үг биш. Сүүлд харагдсан цагийг шалгана уу.</li>
        <li>Хөтчөө хаах нь системээс гарсанд тооцогдохгүй. Нэвтрэлт хугацаа дуустал хүчинтэй хэвээр үлдэнэ.</li>
        <li><b className="text-foreground">Гарсан</b> нь хэрэглэгч өөрөө гарах товч дарсныг, <b className="text-foreground">Хугацаа дууссан</b> нь нэвтрэлтийн хүчинтэй хугацаа өнгөрснийг илэрхийлнэ.</li>
        <li>IP-ээр тогтоосон байршил ойролцоо бөгөөд VPN ашигласан бол буруу байж болно. Тодорхойлох боломжгүй бол шууд бичигдэнэ.</li>
        <li>Энэ хяналт эхлэхээс өмнөх нэвтрэлтүүд бүртгэгдээгүй. Тухайн хэрэглэгч дараа нэвтрэх үед бүртгэл үүснэ.</li>
      </ul>
    </details>

    <div className="grid gap-2 border-b border-border px-5 py-3 sm:grid-cols-[1fr_auto_auto]">
      <Input value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} placeholder="Нэвтрэх нэрээр хайх" className="h-9" data-testid="input-login-sessions-username" />
      <select value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }} className={selectCls} data-testid="select-login-sessions-role"><option value="">Бүх эрх</option>{Object.entries(userRoleLabels).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={selectCls} data-testid="select-login-sessions-status"><option value="">Бүх төлөв</option><option value="active">Нэвтэрсэн хэвээр</option><option value="ended">Дууссан</option></select>
    </div>

    {q.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-14" /><LoadingBlock className="h-14" /><LoadingBlock className="h-14" /></div>
      : q.isError ? <ErrorBlock onRetry={() => q.refetch()} />
      : !data?.items.length ? <EmptyState title="Нэвтрэлт олдсонгүй" detail={username || role || status ? 'Шүүлтүүрээ өөрчилж дахин үзнэ үү.' : 'Хэрэглэгчид дараа нэвтрэх үед энд бүртгэгдэнэ.'} icon={MonitorSmartphone} />
      : <>
        <div className="hidden overflow-x-auto md:block"><table className="w-full text-sm">
          <thead className="bg-secondary/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground"><tr><th className="px-5 py-2.5 font-semibold">Хэрэглэгч</th><th className="px-3 py-2.5 font-semibold">Төлөв</th><th className="px-3 py-2.5 font-semibold">Төхөөрөмж</th><th className="px-3 py-2.5 font-semibold">IP / Байршил</th><th className="px-3 py-2.5 font-semibold">Нэвтэрсэн</th><th className="px-5 py-2.5 font-semibold">Сүүлд харагдсан</th></tr></thead>
          <tbody className="divide-y divide-border">{data.items.map((s) => <tr key={s.id} data-testid={`row-login-session-${s.id}`} className="align-top">
            <td className="px-5 py-3"><p className="font-semibold">{s.username}</p><p className="text-[11px] text-muted-foreground">{userRoleLabels[s.role] ?? s.role}</p></td>
            <td className="px-3 py-3"><StatusBadge s={s} /></td>
            <td className="px-3 py-3 text-xs"><p>{s.device}</p><p className="text-muted-foreground">{s.browser}</p></td>
            <td className="px-3 py-3 text-xs"><p className="font-mono">{s.ip ?? 'IP тодорхойгүй'}</p><p className="text-muted-foreground">{location(s)}</p></td>
            <td className="px-3 py-3 font-mono text-xs">{formatTime(s.loggedInAt)}</td>
            <td className="px-5 py-3 text-xs"><p className="font-mono">{formatTime(s.lastSeenAt)}</p><EndLine s={s} /></td>
          </tr>)}</tbody>
        </table></div>
        <div className="divide-y divide-border md:hidden">{data.items.map((s) => <div key={s.id} className="space-y-2 px-5 py-4" data-testid={`card-login-session-${s.id}`}>
          <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-semibold">{s.username}</p><p className="text-[11px] text-muted-foreground">{userRoleLabels[s.role] ?? s.role}</p></div><StatusBadge s={s} /></div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs"><dt className="text-muted-foreground">Төхөөрөмж</dt><dd>{s.device} · {s.browser}</dd><dt className="text-muted-foreground">IP</dt><dd className="font-mono">{s.ip ?? 'IP тодорхойгүй'}</dd><dt className="text-muted-foreground">Байршил</dt><dd>{location(s)}</dd><dt className="text-muted-foreground">Нэвтэрсэн</dt><dd className="font-mono">{formatTime(s.loggedInAt)}</dd><dt className="text-muted-foreground">Сүүлд</dt><dd className="font-mono">{formatTime(s.lastSeenAt)}</dd></dl>
          <EndLine s={s} />
        </div>)}</div>
      </>}

    {data && data.total > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 text-xs text-muted-foreground">
      <span data-testid="text-login-sessions-total">Нийт {data.total} · {data.page}/{totalPages} хуудас · Серверийн цаг {formatTime(data.serverTime)}</span>
      <div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1 || q.isFetching} onClick={() => setPage((p) => Math.max(1, p - 1))} data-testid="button-login-sessions-prev"><ChevronLeft className="size-4" />Өмнөх</Button><Button variant="outline" size="sm" disabled={page >= totalPages || q.isFetching} onClick={() => setPage((p) => p + 1)} data-testid="button-login-sessions-next">Дараах<ChevronRight className="size-4" /></Button></div>
    </div>}
  </section>;
}

function StatusBadge({ s }: { s: LoginSessionRecord }) {
  const m = statusMeta[s.status] ?? { label: s.status, cls: 'bg-secondary border-border' };
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${m.cls}`} data-testid={`status-login-session-${s.id}`}>{m.label}</span>;
}

function EndLine({ s }: { s: LoginSessionRecord }) {
  if (s.status === 'active') return <p className="text-[11px] text-muted-foreground">Хүчинтэй: {formatTime(s.expiresAt)} хүртэл</p>;
  if (s.status === 'revoked') return <p className="text-[11px] text-muted-foreground">Хүчингүй болсон цаг хадгалагдаагүй</p>;
  return <p className="text-[11px] text-muted-foreground">Дууссан: {formatTime(s.endedAt ?? s.expiresAt)}</p>;
}
