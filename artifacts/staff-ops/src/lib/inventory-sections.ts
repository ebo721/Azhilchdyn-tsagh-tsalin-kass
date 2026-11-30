import { STAFF_MENU_SECTIONS } from '@workspace/api-zod/staff-menu-policy';

export const inventorySections = STAFF_MENU_SECTIONS
  .filter((section): section is Extract<typeof STAFF_MENU_SECTIONS[number], { parent: '/inventory' }> => section.parent === '/inventory')
  .map(section => ({ value: section.key, label: section.label }));
export type InventorySection = typeof inventorySections[number]['value'];
export const INVENTORY_PATH = '/inventory';
export function parseInventorySection(search: string): InventorySection {
  const value = new URLSearchParams(search).get('section');
  return inventorySections.find((s) => s.value === value)?.value ?? 'stock';
}
export function inventorySectionHref(section: InventorySection) {
  return section === 'stock' ? INVENTORY_PATH : `${INVENTORY_PATH}?section=${section}`;
}
