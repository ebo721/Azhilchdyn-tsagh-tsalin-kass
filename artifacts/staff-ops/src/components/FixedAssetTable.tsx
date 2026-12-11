import type { FixedAsset } from '@workspace/api-client-react';
import { Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { dateLabel, money } from '@/lib/app-shared';

export function FixedAssetTable({ assets, onEdit, onDelete, deleting }: {
  assets: FixedAsset[]; onEdit: (asset: FixedAsset) => void;
  onDelete: (asset: FixedAsset) => void; deleting: boolean;
}) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[1160px] text-left">
    <thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr>
      {['Огноо', 'Код, нэр', 'Нэгж үнэ', 'Тоо', 'Анхны өртөг', 'Үлдэгдэл өртөг', 'Элэгдэл', 'Төлөв', 'Банкны холбоос', 'Үйлдэл']
        .map(label => <th key={label} className="px-4 py-3">{label}</th>)}
    </tr></thead>
    <tbody className="divide-y divide-border">{assets.map(asset => <tr key={asset.id} data-testid={`row-fixed-asset-${asset.id}`}>
      <td className="px-4 py-4 text-xs">{dateLabel(asset.date)}</td>
      <td className="px-4 py-4 text-sm"><p className="font-mono text-xs text-muted-foreground">{asset.assetCode ?? '—'}</p>
        <p className="font-semibold">{asset.name}</p>
        <p className="text-xs text-muted-foreground">{[asset.details?.category, asset.details?.location, asset.details?.responsibleName].filter(Boolean).join(' · ')}</p>
      </td>
      <td className="px-4 py-4 text-right font-mono text-sm">{money(asset.unitPrice)}</td>
      <td className="px-4 py-4 text-right font-mono text-sm">{asset.quantity}</td>
      <td className="px-4 py-4 text-right font-mono text-sm">{money(asset.totalAmount)}</td>
      <td className="px-4 py-4 text-right font-mono text-sm font-bold" data-testid={`value-fixed-asset-book-${asset.id}`}>{money(asset.bookValue ?? asset.totalAmount)}</td>
      <td className="px-4 py-4 text-xs">{asset.details?.depreciationEnabled
        ? <><p>{asset.details.usefulLifeMonths} сар · {asset.details.depreciationStartMonth}</p><p className="text-muted-foreground">Төлөвлөсөн: {money(asset.monthlyDepreciation ?? 0)}/сар</p></>
        : 'Тооцохгүй'}</td>
      <td className="px-4 py-4 text-xs">{asset.purchased ? 'Худалдан авсан' : 'Бүртгэсэн'}</td>
      <td className="px-4 py-4 text-xs" data-testid={`status-fixed-asset-bank-link-${asset.id}`}>{asset.bankTransactionId
        ? <span className="font-semibold text-emerald-700">Холбогдсон · банк #{asset.bankTransactionId}</span>
        : asset.payableId
          ? <span className="font-semibold text-primary" data-testid={`status-fixed-asset-payable-link-${asset.id}`}>Ажилтны өглөг #{asset.payableId}</span>
          : <span className="text-muted-foreground">Банкны холбоосгүй</span>}</td>
      <td className="px-4 py-4"><div className="flex justify-end gap-1">
        <Button size="icon" variant="ghost" aria-label={`${asset.name} засах`} onClick={() => onEdit(asset)} data-testid={`button-edit-fixed-asset-${asset.id}`}><Pencil className="size-4" /></Button>
        <Button size="icon" variant="ghost" aria-label={`${asset.name} устгах`} disabled={deleting} onClick={() => onDelete(asset)} data-testid={`button-delete-fixed-asset-${asset.id}`}><Trash2 className="size-4" /></Button>
      </div></td>
    </tr>)}</tbody>
  </table></div>;
}
