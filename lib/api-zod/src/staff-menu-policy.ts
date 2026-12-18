/** One menu catalog for navigation, account forms and server restrictions. */
export const STAFF_MENUS = [
  { path: "/", label: "Статистик" },
  { path: "/employees", label: "Ажилчид" },
  { path: "/attendance", label: "Ирц" },
  { path: "/attendance/devices", label: "Ирцийн төхөөрөмж" },
  { path: "/hour-balance", label: "Цагийн баланс" },
  { path: "/payroll", label: "Цалин" },
  { path: "/cash", label: "Касс" },
  { path: "/bank-transactions", label: "Банкны гүйлгээ" },
  { path: "/operating-expenses", label: "Үйл ажиллагааны зардал" },
  { path: "/inventory", label: "Бараа материал" },
  { path: "/meals", label: "Хоолны цэс" },
  { path: "/meal-schedule", label: "Хоолны хуваарь" },
  { path: "/meal-counts", label: "Хоолны тоо" },
  { path: "/fixed-assets", label: "Эд хөрөнгө" },
  { path: "/journal", label: "Ерөнхий журнал" },
  { path: "/balance", label: "Баланс" },
  { path: "/ar-ap", label: "Авлага, Өглөг" },
  { path: "/deletion-requests", label: "Устгах хүсэлт" },
  { path: "/users", label: "Хэрэглэгчийн тохиргоо" },
  { path: "/public-holidays", label: "Бүх нийтийн амралтын өдөр" },
  { path: "/payroll-settings", label: "Цалингийн тохируулга" },
] as const;

export type StaffMenuPath = typeof STAFF_MENUS[number]["path"];
/** Section URLs are also stored in menuPaths; parent grants include all children. */
export const STAFF_MENU_SECTIONS = [
  { parent: "/payroll", key: "advance", label: "Урьдчилгаа цалин" },
  { parent: "/payroll", key: "final", label: "Сүүл цалин" },
  { parent: "/inventory", key: "stock", label: "Үлдэгдэл" },
  { parent: "/inventory", key: "requests", label: "Захиалга" },
  { parent: "/inventory", key: "purchases", label: "Худалдан авалт" },
  { parent: "/inventory", key: "issues", label: "Зарлага" },
  { parent: "/inventory", key: "suppliers", label: "Харилцагч" },
] as const satisfies readonly { parent: StaffMenuPath; key: string; label: string }[];
export const sectionMenuPath = (parent: string, section: string) => `${parent}?section=${section}`;
/** Fine-grained action permissions stored inside `editableMenuPaths`. */
export const INVENTORY_PURCHASE_PAYMENT_PERMISSION = "/inventory?section=purchases&action=payment" as const;
export const STAFF_MENU_ACTIONS = [
  {
    path: INVENTORY_PURCHASE_PAYMENT_PERMISSION,
    parent: "/inventory" as StaffMenuPath,
    section: "purchases",
    label: "Төлбөр төлөх / цуцлах",
  },
] as const satisfies readonly { path: string; parent: StaffMenuPath; section: string; label: string }[];
export type StaffMenuActionPath = typeof STAFF_MENU_ACTIONS[number]["path"];
export const ALL_MENU_PATHS: readonly string[] = [
  ...STAFF_MENUS.map(menu => menu.path),
  ...STAFF_MENU_SECTIONS.map(section => sectionMenuPath(section.parent, section.key)),
];
export const ALL_EDITABLE_MENU_PATHS: readonly string[] = [
  ...ALL_MENU_PATHS,
  ...STAFF_MENU_ACTIONS.map(action => action.path),
];
export function hasMenuSection(role: MenuStaffRole, selected: readonly string[] | null | undefined, parent: StaffMenuPath, section: string) {
  return selected == null ? defaultMenuPaths(role).includes(parent)
    : selected.includes(parent) || selected.includes(sectionMenuPath(parent, section));
}
export function menuLandingHref(parent: StaffMenuPath, selected?: readonly string[] | null): string {
  if (selected == null || selected.includes(parent)) return parent;
  return STAFF_MENU_SECTIONS.filter(section => section.parent === parent)
    .map(section => sectionMenuPath(parent, section.key)).find(path => selected.includes(path)) ?? parent;
}
export function canOpenMenuPage(role: MenuStaffRole, selected: readonly string[] | null | undefined, path: string, search = "") {
  const parent = menuForPage(path);
  if (!parent || !accessibleMenuPaths(role, selected).includes(parent)) return false;
  if (parent === "/inventory" || parent === "/payroll") {
    const fallback = parent === "/inventory" ? "stock" : "final";
    const raw = /(?:^\??|&)section=([^&]*)/.exec(search)?.[1];
    let section = fallback;
    try { if (raw !== undefined) section = decodeURIComponent(raw.replace(/\+/g, " ")); } catch { return false; }
    return hasMenuSection(role, selected, parent, section);
  }
  return true;
}
export const ROLE_MENU_PATHS = {
  admin: STAFF_MENUS.map(menu => menu.path),
  hr: ["/employees", "/attendance", "/attendance/devices", "/hour-balance", "/meal-counts"],
  accountant: ["/employees", "/hour-balance", "/payroll", "/cash", "/bank-transactions", "/operating-expenses", "/journal", "/balance", "/ar-ap", "/meal-counts"],
  warehouse: ["/inventory", "/fixed-assets", "/operating-expenses", "/meals", "/meal-schedule", "/meal-counts"],
  viewer: ["/employees", "/attendance", "/hour-balance", "/payroll", "/cash", "/bank-transactions", "/operating-expenses", "/inventory", "/fixed-assets", "/journal", "/balance", "/ar-ap", "/meals", "/meal-schedule", "/meal-counts"],
  technologist: ["/meals", "/meal-schedule", "/meal-counts"],
} satisfies Record<string, readonly StaffMenuPath[]>;
export type MenuStaffRole = keyof typeof ROLE_MENU_PATHS;

export function defaultMenuPaths(role: MenuStaffRole): StaffMenuPath[] {
  // Preserve the existing warehouse sidebar, including its absent expenses link.
  return ROLE_MENU_PATHS[role].filter(path => role !== "warehouse" || path !== "/operating-expenses");
}

export function accessibleMenuPaths(role: MenuStaffRole, selected?: readonly string[] | null): StaffMenuPath[] {
  return selected == null ? [...ROLE_MENU_PATHS[role]]
    : STAFF_MENUS.filter(menu => selected.includes(menu.path)
      || STAFF_MENU_SECTIONS.some(section => section.parent === menu.path && selected.includes(sectionMenuPath(section.parent, section.key))))
      .map(menu => menu.path);
}

export function visibleMenuPaths(role: MenuStaffRole, selected?: readonly string[] | null): StaffMenuPath[] {
  return selected == null ? defaultMenuPaths(role) : accessibleMenuPaths(role, selected);
}

export function validMenuSelection(role: MenuStaffRole, selected: unknown): selected is string[] | null {
  if (selected === null) return true;
  return Array.isArray(selected) && selected.length <= ALL_MENU_PATHS.length
    && new Set(selected).size === selected.length
    && selected.every(path => typeof path === "string" && ALL_MENU_PATHS.includes(path))
    && (role !== "admin" || selected.includes("/users"));
}

export function menuForPage(path: string): StaffMenuPath | undefined {
  const clean = path.replace(/\/+$/, "") || "/";
  return [...STAFF_MENUS].reverse().find(menu =>
    clean === menu.path || (menu.path !== "/" && clean.startsWith(`${menu.path}/`)))?.path;
}

/** Menus that are read-only reports or reserved strictly for administrators. */
export const NON_EDITABLE_MENU_PATHS: readonly StaffMenuPath[] = [
  "/",
  "/hour-balance",
  "/balance",
  "/deletion-requests",
  "/users",
  "/public-holidays",
  "/payroll-settings",
];

export const ROLE_EDITABLE_MENU_PATHS = {
  admin: STAFF_MENUS.map(menu => menu.path),
  hr: ["/employees", "/attendance", "/attendance/devices", "/meal-counts"],
  accountant: ["/employees", "/payroll", "/cash", "/bank-transactions", "/operating-expenses", "/journal", "/ar-ap", "/meal-counts"],
  warehouse: ["/inventory", "/fixed-assets", "/operating-expenses", "/meals", "/meal-schedule", "/meal-counts"],
  viewer: [],
  technologist: ["/meals", "/meal-schedule"],
} satisfies Record<MenuStaffRole, readonly StaffMenuPath[]>;

export function isEditableMenuPath(path: string): boolean {
  if (!ALL_EDITABLE_MENU_PATHS.includes(path)) return false;
  const parent = (path.split("?")[0] || "/") as StaffMenuPath;
  return !NON_EDITABLE_MENU_PATHS.includes(parent);
}

export function defaultEditableMenuPaths(role: MenuStaffRole, selectedMenus?: readonly string[] | null): string[] {
  const base = ROLE_EDITABLE_MENU_PATHS[role].filter(path => role === "admin" || !NON_EDITABLE_MENU_PATHS.includes(path));
  const result: string[] = [];
  if (selectedMenus == null) {
    result.push(...base);
  } else {
    for (const parent of base) {
      if (selectedMenus.includes(parent)) {
        result.push(parent);
      } else {
        for (const section of STAFF_MENU_SECTIONS) {
          if (section.parent === parent) {
            const child = sectionMenuPath(parent, section.key);
            if (selectedMenus.includes(child)) result.push(child);
          }
        }
      }
    }
  }
  for (const action of STAFF_MENU_ACTIONS) {
    if (base.includes(action.parent) && hasMenuSection(role, selectedMenus, action.parent, action.section)) {
      result.push(action.path);
    }
  }
  return result;
}

export function canUseMenuAction(
  role: MenuStaffRole,
  menuPaths: readonly string[] | null | undefined,
  editableMenuPaths: readonly string[] | null | undefined,
  actionPath: StaffMenuActionPath,
): boolean {
  const action = STAFF_MENU_ACTIONS.find(item => item.path === actionPath);
  if (!action) return false;
  if (!hasMenuSection(role, menuPaths, action.parent, action.section)) return false;
  if (role === "admin") return true;
  if (editableMenuPaths == null) {
    return (ROLE_EDITABLE_MENU_PATHS[role] as readonly StaffMenuPath[]).includes(action.parent);
  }
  return editableMenuPaths.includes(actionPath);
}

export function canEditMenu(
  role: MenuStaffRole,
  menuPaths: readonly string[] | null | undefined,
  editableMenuPaths: readonly string[] | null | undefined,
  parent: StaffMenuPath,
  section?: string,
): boolean {
  if (section) {
    if (!hasMenuSection(role, menuPaths, parent, section)) return false;
  } else {
    if (!accessibleMenuPaths(role, menuPaths).includes(parent)) return false;
  }
  if (role === "admin") return true;
  if (NON_EDITABLE_MENU_PATHS.includes(parent)) return false;
  if (editableMenuPaths == null) return (ROLE_EDITABLE_MENU_PATHS[role] as readonly StaffMenuPath[]).includes(parent);
  if (section) {
    return editableMenuPaths.includes(parent) || editableMenuPaths.includes(sectionMenuPath(parent, section));
  }
  return editableMenuPaths.includes(parent)
    || STAFF_MENU_SECTIONS.some(s => s.parent === parent && editableMenuPaths.includes(sectionMenuPath(parent, s.key)));
}

export function validEditableMenuSelection(
  role: MenuStaffRole,
  menuPaths: readonly string[] | null,
  editableMenuPaths: unknown,
): editableMenuPaths is string[] | null {
  if (editableMenuPaths === null) return true;
  if (!Array.isArray(editableMenuPaths) || editableMenuPaths.length > ALL_EDITABLE_MENU_PATHS.length
    || new Set(editableMenuPaths).size !== editableMenuPaths.length) return false;
  return editableMenuPaths.every(path => {
    if (typeof path !== "string" || !ALL_EDITABLE_MENU_PATHS.includes(path)) return false;
    if (role !== "admin" && !isEditableMenuPath(path)) return false;
    const action = STAFF_MENU_ACTIONS.find(item => item.path === path);
    if (action) {
      return hasMenuSection(role, menuPaths, action.parent, action.section);
    }
    const [parentRaw, query] = path.split("?");
    const parent = parentRaw as StaffMenuPath;
    if (query?.startsWith("section=")) {
      return hasMenuSection(role, menuPaths, parent, query.slice("section=".length));
    }
    return menuPaths == null ? (ROLE_MENU_PATHS[role] as readonly StaffMenuPath[]).includes(parent) : menuPaths.includes(parent);
  });
}
