import type { CashTransactionSuggestion } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { dateLabel, money } from '@/lib/app-shared';

export function BankCashSuggestionCard({ suggestion: row, pending, onLink }: {
  suggestion: CashTransactionSuggestion;
  pending: boolean;
  onLink: (row: CashTransactionSuggestion) => void;
}) {
  const excess = row.overpaymentAmount ?? 0;
  return <article className="rounded-xl border border-border bg-secondary/25 p-4" data-testid={`card-bank-cash-suggestion-${row.id}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="w-full min-w-0 sm:w-auto sm:flex-1">
        <p className="break-words font-semibold">{row.description}</p>
        {['payroll', 'payroll_advance'].includes(row.transactionKind) &&
          <span className="text-xs font-bold text-violet-800">{row.transactionKind === 'payroll' ? 'Сүүл цалин' : 'Урьдчилгаа цалин'}</span>}
        {row.journalEntryId && <p className="text-xs text-blue-800">Одоогийн журнал #{row.journalEntryId}-г солино</p>}
        {(row.bankVerifiedAt || row.bankTransactionId) && <p className="text-xs text-emerald-800">Банкны хуулгаар баталгаажсан</p>}
        <p className="mt-1 text-xs text-muted-foreground">{dateLabel(row.date)} · {row.type === 'income' ? 'Орлого' : 'Зарлага'} · {row.category}</p>
        <p className="mt-1 text-xs text-muted-foreground">Тохирц: {row.score.toFixed(2)}% ({row.score >= 80 ? 'өндөр' : row.score >= 50 ? 'дунд' : 'бага'})</p>
        {excess > 0 && <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid={`payroll-overpayment-${row.id}`}>
          <p>Банкны нийт шилжүүлэг: <strong>{money(row.amount + excess)}</strong></p>
          <p>Бүртгэсэн цалин: <strong>{money(row.amount)}</strong></p>
          <p>Ажилтны авлага болох зөрүү: <strong>{money(excess)}</strong></p>
          <p className="mt-1">Цалин, өмнөх төлөлтийг өөрчлөхгүй. Зөрүүг авлага, кассын тусдаа зарлагаар бүртгэнэ.</p>
        </div>}
      </div>
      <div className="w-full max-w-full text-right sm:w-auto">
        <p className="font-mono text-sm font-bold">{row.type === 'income' ? '+' : '−'}{money(row.amount)}</p>
        <Button type="button" size="sm" className="mt-2 h-auto whitespace-normal py-2" disabled={pending}
          onClick={() => onLink(row)} aria-label={`${row.description} кассын гүйлгээтэй холбох`}
          data-testid={`button-link-bank-transaction-to-cash-${row.id}`}>
          {pending ? 'Холбож байна...' : excess > 0 ? 'Холбож, зөрүүг авлага болгох' : 'Энэ гүйлгээтэй холбох'}
        </Button>
      </div>
    </div>
  </article>;
}
