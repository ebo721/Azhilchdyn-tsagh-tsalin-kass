import type { InventoryPurchase } from '@workspace/api-client-react';
import { bankDateTimeLabel } from '@/pages/Cash';
import { money } from '@/lib/app-shared';

export function PurchaseBankConnection({ purchase, detail = false }: {
  purchase: InventoryPurchase; detail?: boolean;
}) {
  const links = purchase.bankConnections?.length
    ? purchase.bankConnections
    : purchase.bankConnection
      ? [purchase.bankConnection]
      : [];
  const hasLinks = links.length > 0;
  return <div className="mt-2 space-y-1" data-testid={`purchase-bank-connection-${purchase.id}`}>
    <span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-bold ${hasLinks
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : 'border-slate-200 bg-slate-100 text-slate-700'}`}>
      {hasLinks ? (links.length > 1 ? `Банктай холбогдсон (${links.length} гүйлгээ)` : 'Банктай холбогдсон') : 'Банктай холбогдоогүй'}
    </span>
    {hasLinks && <p className="text-xs text-muted-foreground">
      {links.length === 1
        ? `Банк #${links[0].id}${links[0].kind === 'group' ? ' · Багц төлбөр' : ''}`
        : `Банк ${links.map((item) => `#${item.id}`).join(', ')}`}
    </p>}
    {detail && hasLinks && <div className="space-y-2">
      {links.map((link) => <dl key={link.id} className="space-y-1 rounded-xl border border-border p-3 text-sm">
        <div><dt className="text-xs text-muted-foreground">Гүйлгээний огноо</dt><dd>{bankDateTimeLabel(link.transactionAt)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">{link.kind === 'group' ? 'Банкны нийт дүн' : 'Гүйлгээний дүн'}</dt><dd className="font-mono">{money(link.amount)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Гүйлгээний утга</dt><dd className="break-words">{link.description || '—'}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Банкны данс</dt><dd className="break-words">{link.account || '—'}</dd></div>
      </dl>)}
    </div>}
    {detail && !hasLinks && <p className="text-xs text-muted-foreground">{purchase.paid
      ? 'Өмнө нь банкны холбоосгүй баталсан төлбөр. Шинэ төлбөр батлахад банкны гүйлгээ заавал холбоно.'
      : 'Төлбөр төлсөн болгохын тулд банкны гүйлгээтэй холбоно.'}</p>}
  </div>;
}
