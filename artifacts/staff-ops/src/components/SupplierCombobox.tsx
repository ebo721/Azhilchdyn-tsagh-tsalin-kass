import { useEffect, useMemo, useRef, useState } from 'react';
import type { InventorySupplier } from '@workspace/api-client-react';
import { cn } from '@/lib/utils';

type SupplierOption = Pick<InventorySupplier, 'id' | 'name'> & { purchaseCount?: number };

type Props = {
  suppliers: SupplierOption[];
  value: string;
  onChange: (value: string, matched?: SupplierOption | null) => void;
  placeholder?: string;
  disabled?: boolean;
  excludeId?: number;
  existingOnly?: boolean;
  className?: string;
  testId?: string;
  ariaLabel?: string;
};

const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('mn-MN');

export function SupplierCombobox({
  suppliers,
  value,
  onChange,
  placeholder = 'Нэр бичиж хайх...',
  disabled = false,
  excludeId,
  existingOnly = false,
  className,
  testId,
  ariaLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const candidates = useMemo(() => {
    const base = excludeId == null ? suppliers : suppliers.filter((s) => s.id !== excludeId);
    const query = normalize(value);
    if (!query) return base.slice(0, 20);
    return base
      .filter((s) => normalize(s.name).includes(query))
      .sort((a, b) => {
        const aStarts = normalize(a.name).startsWith(query) ? 0 : 1;
        const bStarts = normalize(b.name).startsWith(query) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.name.localeCompare(b.name, 'mn');
      })
      .slice(0, 20);
  }, [suppliers, excludeId, value]);

  const exactMatch = useMemo(() => {
    const query = normalize(value);
    if (!query) return null;
    const base = excludeId == null ? suppliers : suppliers.filter((s) => s.id !== excludeId);
    return base.find((s) => normalize(s.name) === query) ?? null;
  }, [suppliers, excludeId, value]);

  useEffect(() => {
    setHighlight(0);
  }, [value, open]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const selectOption = (option: SupplierOption) => {
    onChange(option.name, option);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <input
        type="text"
        autoComplete="off"
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-autocomplete="list"
        data-testid={testId}
        className={cn(
          'h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-50',
          className,
        )}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          const next = event.target.value;
          const base = excludeId == null ? suppliers : suppliers.filter((s) => s.id !== excludeId);
          const matched = base.find((s) => normalize(s.name) === normalize(next)) ?? null;
          onChange(next, matched);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (!open) {
            if (event.key === 'ArrowDown') setOpen(true);
            return;
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setHighlight((prev) => (candidates.length ? (prev + 1) % candidates.length : 0));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setHighlight((prev) => (candidates.length ? (prev - 1 + candidates.length) % candidates.length : 0));
          } else if (event.key === 'Enter' && candidates[highlight]) {
            event.preventDefault();
            selectOption(candidates[highlight]);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {open && !disabled && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
          data-testid={testId ? `${testId}-list` : undefined}
        >
          {candidates.length > 0 ? (
            candidates.map((option, index) => (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={index === highlight}
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectOption(option);
                }}
                onMouseEnter={() => setHighlight(index)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                  index === highlight ? 'bg-secondary text-foreground' : 'text-foreground hover:bg-secondary/60',
                )}
                data-testid={testId ? `${testId}-option-${option.id}` : undefined}
              >
                <span className="min-w-0 truncate font-medium">{option.name}</span>
                {typeof option.purchaseCount === 'number' && (
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {option.purchaseCount} худалдан авалт
                  </span>
                )}
              </button>
            ))
          ) : (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">
              Тохирох харилцагч сангаас олдсонгүй.
            </p>
          )}
          {!existingOnly && value.trim() && !exactMatch && (
            <div className="mt-1 border-t border-border px-2.5 py-1.5 text-[11px] text-muted-foreground">
              Шинэ харилцагчаар бүртгэгдэнэ: <strong className="text-foreground">{value.trim()}</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
