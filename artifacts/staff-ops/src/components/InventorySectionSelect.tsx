import { inventorySections, type InventorySection } from '@/lib/inventory-sections';
import { useGetAuthSession } from '@workspace/api-client-react';
import { hasMenuSection, type MenuStaffRole } from '@workspace/api-zod/staff-menu-policy';

/** Compact section selector for phones; desktop navigation lives in the sidebar. */
export function InventorySectionSelect({ value, onChange }: { value: InventorySection; onChange: (s: InventorySection) => void }) {
  const session = useGetAuthSession();
  const sections = inventorySections.filter(s => hasMenuSection((session.data?.role ?? 'viewer') as MenuStaffRole, session.data?.menuPaths, '/inventory', s.value));
  return <label className="flex min-w-0 flex-1 items-center gap-2 text-xs font-semibold lg:hidden">
    <span className="shrink-0 text-muted-foreground">Хэсэг</span>
    <select value={value} onChange={(e) => onChange(e.target.value as InventorySection)} className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm font-bold" aria-label="Бараа материалын хэсэг сонгох" data-testid="select-inventory-section">
      {sections.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
    </select>
  </label>;
}
