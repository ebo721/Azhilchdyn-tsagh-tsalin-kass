import { STAFF_MENUS, hasMenuSection, menuForPage, visibleMenuPaths, type MenuStaffRole, type StaffMenuPath } from '@workspace/api-zod/staff-menu-policy';
import { inventorySectionHref, inventorySections, parseInventorySection, type InventorySection } from './inventory-sections';
import { payrollSectionHref, payrollSections, parsePayrollSection } from './payroll-sections';

export const navigationGroups = [
  { id: 'people', label: 'Хүний нөөц, ирц', paths: ['/employees', '/attendance', '/hour-balance', '/attendance/devices'] },
  { id: 'payroll', label: 'Цалин', paths: ['/payroll'] },
  { id: 'finance', label: 'Санхүү', paths: ['/bank-transactions', '/cash', '/ar-ap', '/operating-expenses', '/journal', '/balance'] },
  { id: 'inventory', label: 'Бараа материал, хөрөнгө', paths: ['/inventory', '/fixed-assets'] },
  { id: 'meals', label: 'Хоол үйлдвэрлэл', paths: ['/meals', '/meal-schedule', '/meal-counts'] },
  { id: 'management', label: 'Удирдлага', paths: ['/payroll-settings', '/public-holidays', '/deletion-requests', '/users'] },
] as const satisfies readonly { id: string; label: string; paths: readonly StaffMenuPath[] }[];

export type NavigationGroupId = typeof navigationGroups[number]['id'];
export type NavigationLink = { href: string; label: string; testId: string; active: boolean };
const stockOrder: InventorySection[] = ['stock', 'requests', 'purchases', 'issues', 'suppliers'];

/** Presentation only: retain the shared policy as the sole authority for access. */
export function buildNavigation(role: MenuStaffRole, selected: readonly string[] | null | undefined, location: string, search: string) {
  const visible = visibleMenuPaths(role, selected);
  const current = menuForPage(location);
  const label = (path: StaffMenuPath) => STAFF_MENUS.find(menu => menu.path === path)!.label;
  const groups = navigationGroups.map(group => ({
    ...group,
    links: group.paths.filter(path => visible.includes(path)).flatMap((path): NavigationLink[] => {
      if (path === '/payroll') return payrollSections.filter(section => hasMenuSection(role, selected, path, section.value)).map(section => ({
        href: payrollSectionHref(section.value, current === path ? search : ''),
        label: section.label, testId: `link-nav-payroll-${section.value}`,
        active: current === path && parsePayrollSection(search) === section.value,
      }));
      if (path === '/inventory') return stockOrder.filter(value => hasMenuSection(role, selected, path, value)).map(value => ({
        href: inventorySectionHref(value), label: inventorySections.find(section => section.value === value)!.label,
        testId: `link-nav-inventory-${value}`, active: current === path && parseInventorySection(search) === value,
      }));
      return [{ href: path, label: label(path), testId: `link-nav-${label(path)}`, active: current === path }];
    }),
  })).filter(group => group.links.length > 0);
  return {
    groups,
    showStatistics: visible.includes('/'),
    homeHref: visible.includes('/') ? '/' : groups[0]?.links[0]?.href ?? '/',
    activeLabel: groups.flatMap(group => group.links).find(link => link.active)?.label ?? label(current ?? '/'),
  };
}
