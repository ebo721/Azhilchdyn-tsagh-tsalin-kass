import { useGetAuthSession } from '@workspace/api-client-react';
import {
  canEditMenu,
  canUseMenuAction,
  type MenuStaffRole,
  type StaffMenuActionPath,
  type StaffMenuPath,
} from '@workspace/api-zod/staff-menu-policy';

/** Shared per-module edit permission check for all staff-ops pages. */
export function useCanEditMenu(parent: StaffMenuPath, section?: string): boolean {
  const session = useGetAuthSession();
  const data = session.data;
  if (!data?.authenticated || !data.role) return false;
  return canEditMenu(data.role as MenuStaffRole, data.menuPaths, data.editableMenuPaths, parent, section);
}

/** Shared fine-grained action permission check for all staff-ops pages. */
export function useCanUseMenuAction(actionPath: StaffMenuActionPath): boolean {
  const session = useGetAuthSession();
  const data = session.data;
  if (!data?.authenticated || !data.role) return false;
  return canUseMenuAction(data.role as MenuStaffRole, data.menuPaths, data.editableMenuPaths, actionPath);
}
