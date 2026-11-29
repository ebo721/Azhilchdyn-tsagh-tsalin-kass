import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Banknote, ChevronRight, LayoutDashboard, PackageOpen, ShieldCheck, UsersRound, Utensils, WalletCards } from 'lucide-react';
import { cn } from '@/lib/utils';
import { type NavigationGroupId, type buildNavigation } from '@/lib/navigation-groups';

type Navigation = ReturnType<typeof buildNavigation>;
const icons = { people: UsersRound, payroll: Banknote, finance: WalletCards, inventory: PackageOpen, meals: Utensils, management: ShieldCheck };
type Expanded = Partial<Record<NavigationGroupId, boolean>>;

function loadExpanded(key: string): Expanded {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([id, open]) => id in icons && typeof open === 'boolean'));
  } catch { return {}; } // Storage may be unavailable; navigation must remain usable.
}

export function GroupedNavigation({ navigation, location, storageKey, onNavigate }: {
  navigation: Navigation; location: string; storageKey: string; onNavigate: () => void;
}) {
  const activeGroup = navigation.groups.find(group => group.links.some(link => link.active))?.id;
  const activeHref = navigation.groups.flatMap(group => group.links).find(link => link.active)?.href;
  const [expanded, setExpanded] = useState<Expanded>(() => ({
    ...loadExpanded(storageKey), ...(activeGroup ? { [activeGroup]: true } : {}),
  }));
  useEffect(() => {
    if (activeGroup) setExpanded(value => value[activeGroup] ? value : { ...value, [activeGroup]: true });
  }, [activeGroup, activeHref, location]);
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(expanded)); } catch { /* In-memory state still works. */ }
  }, [expanded, storageKey]);
  const toggle = (id: NavigationGroupId) => setExpanded(value => ({ ...value, [id]: !value[id] }));
  return <nav className="mt-8 min-h-0 flex-1 space-y-1 overflow-y-auto pb-4" aria-label="Үндсэн цэс" data-testid="navigation-main">
    {navigation.showStatistics && <Link href="/" onClick={onNavigate} aria-current={location === '/' ? 'page' : undefined}
      className={cn('flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition-colors', location === '/' ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}
      data-testid="link-nav-Статистик"><LayoutDashboard className="size-[17px] shrink-0" /><span>Статистик</span></Link>}
    {navigation.groups.map(group => {
      const Icon = icons[group.id], open = !!expanded[group.id], active = group.id === activeGroup;
      return <div key={group.id} data-testid={`nav-group-${group.id}`}>
        <button type="button" onClick={() => toggle(group.id)} aria-expanded={open} aria-controls={`nav-${group.id}-children`}
          className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition-colors', active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}
          data-testid={`button-toggle-nav-${group.id}`}>
          <Icon className="size-[17px] shrink-0" /><span className="min-w-0 leading-snug">{group.label}</span>
          <ChevronRight className={cn('ml-auto size-4 shrink-0 transition-transform', open && 'rotate-90')} />
        </button>
        {open && <ul id={`nav-${group.id}-children`} className="ml-[22px] mt-1 space-y-0.5 border-l border-sidebar-border pl-3" data-testid={`nav-${group.id}-children`}>
          {group.links.map(link => <li key={link.testId}><Link href={link.href} onClick={onNavigate}
            aria-current={link.active ? 'page' : undefined} data-testid={link.testId}
            className={cn('block rounded-lg px-3 py-2 text-[13px] font-semibold transition-colors', link.active ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}>
            {link.label}
          </Link></li>)}
        </ul>}
      </div>;
    })}
  </nav>;
}
