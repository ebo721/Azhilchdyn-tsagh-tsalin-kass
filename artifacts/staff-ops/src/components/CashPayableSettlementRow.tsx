import { useState } from 'react';
import type { CashPayableSettlement } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui-primitives';
import { dateLabel } from '@/lib/app-shared';

export const PAYABLE_SETTLEMENT_CATEGORY = 'Өглөг';
const money = (amount: number) => `${new Intl.NumberFormat('mn-MN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)} ₮`;

export function CashPayableSettlementRow({ settlement }: { settlement: CashPayableSettlement }) {
  const [open, setOpen] = useState(false);
  const { bankTransaction: bank, journalEntryId, date } = settlement;
  const income = bank.type === 'income';
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-secondary/35" data-testid={`row-cash-payable-${bank.id}`}>
    <time dateTime={date} title={dateLabel(date)} className={`flex size-9 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-semibold ${income ? 'bg-primary/10 text-primary' : 'bg-orange-100 text-orange-800'}`}>{Number(date.slice(8, 10))}</time>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">{bank.description || bank.counterparty || PAYABLE_SETTLEMENT_CATEGORY}</p>
        <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-800">{PAYABLE_SETTLEMENT_CATEGORY}</span>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-800">Журнал бичигдсэн #{journalEntryId}</span>
        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Банкны хуулгаар баталгаажсан</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{bank.counterparty || 'Банкны өглөг'} · {income ? 'Өглөг үүсгэсэн орлого' : 'Өглөг төлсөн зарлага'} · Зөвхөн харах</p>
    </div>
    <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`button-view-cash-payable-${bank.id}`}>Харах</Button>
    <p className={`font-mono text-sm font-bold ${income ? 'text-primary' : 'text-orange-800'}`}>{income ? '+' : '−'}{money(bank.amount)}</p>
    {open && <Modal title="Өглөгийн дэлгэрэнгүй" detail="Банкны эх гүйлгээ · Зөвхөн харах горим" onClose={() => setOpen(false)}>
      <dl className="grid gap-4 text-sm sm:grid-cols-2" data-testid="cash-payable-detail">
        {[
          ['Банкны гүйлгээ', `#${bank.id}`], ['Огноо', dateLabel(date)],
          ['Дүн', money(bank.amount)], ['Журнал', `#${journalEntryId}`],
          ['Төрөл', income ? 'Орлого · Өглөг үүсгэсэн' : 'Зарлага · Өглөг төлсөн'],
          ['Банк', bank.bankName || '—'], ['Өөрийн банкны данс', bank.bankAccountNumber || '—'],
          ['Харьцсан данс', bank.account || '—'], ['Харьцсан тал', bank.counterparty || '—'],
          ['GL данс', [bank.accountCode, bank.accountName].filter(Boolean).join(' — ') || '—'],
          ['Гүйлгээний утга', bank.description || '—'],
        ].map(([label, value]) => <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-1 break-words font-medium [overflow-wrap:anywhere]">{value}</dd>
        </div>)}
      </dl>
      <p className="mt-4 text-xs text-muted-foreground">Банкны эх гүйлгээг харуулж байна. Давхар кассын гүйлгээ, журнал эсвэл зардал үүсгээгүй. Өдөр өндөрлөлтийн бүртгэлийг өөрчлөхгүй.</p>
      <div className="mt-5 flex justify-end"><Button variant="outline" onClick={() => setOpen(false)}>Хаах</Button></div>
    </Modal>}
  </div>;
}
