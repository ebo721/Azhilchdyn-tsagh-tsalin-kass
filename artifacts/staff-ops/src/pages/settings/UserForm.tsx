import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LoadingBlock, Modal } from '@/components/ui-primitives';
import {
  getGetAuthSessionQueryKey,
  getListInventoryCustodiansQueryKey,
  getListUsersQueryKey,
  useCreateUser,
  useListEmployees,
  useUpdateUser,
  type User,
} from '@workspace/api-client-react';
import {
  NON_EDITABLE_MENU_PATHS,
  STAFF_MENUS,
  STAFF_MENU_ACTIONS,
  STAFF_MENU_SECTIONS,
  defaultEditableMenuPaths,
  defaultMenuPaths,
  sectionMenuPath,
  validEditableMenuSelection,
  validMenuSelection,
  type MenuStaffRole,
  type StaffMenuActionPath,
  type StaffMenuPath,
} from '@workspace/api-zod/staff-menu-policy';

export const userRoleLabels: Record<string, string> = {
  admin: 'Админ',
  hr: 'Хүний нөөц (HR)',
  accountant: 'Нягтлан',
  warehouse: 'Нярав (агуулах)',
  viewer: 'Харах эрхтэй',
  technologist: 'Хоолны технологич',
};

function errorMessage(error: unknown, creating: boolean): string {
  const e = error as { status?: number; data?: { error?: string } | null; message?: string } | null;
  if (e?.status === 409) return 'Энэ нэвтрэх нэр аль хэдийн бүртгэлтэй байна. Өөр нэр сонгоно уу.';
  const detail = typeof e?.data?.error === 'string' ? e.data.error : '';
  const base = creating ? 'Хэрэглэгч үүсгэх боломжгүй байна.' : 'Хадгалах боломжгүй байна.';
  return detail ? `${base} ${detail}` : `${base} Нэр, нууц үг болон эрхийн нөхцөлийг шалгана уу.`;
}

/** One form for both creating and editing accounts. */
export function UserFormModal({ user, onClose, onSaved }: { user?: User; onClose: () => void; onSaved?: (message: string) => void }) {
  const creating = !user;
  const create = useCreateUser();
  const update = useUpdateUser();
  const qc = useQueryClient();
  const employees = useListEmployees();
  const [username, setUsername] = useState(user?.username ?? '');
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [role, setRole] = useState<User['role']>(user?.role ?? 'viewer');
  const [password, setPassword] = useState('');
  const [ids, setIds] = useState<number[]>(user?.custodianEmployeeIds ?? []);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>(() => user?.menuPaths ?? defaultMenuPaths((user?.role ?? 'viewer') as MenuStaffRole));
  const [usingDefaults, setUsingDefaults] = useState(user?.menuPaths == null);
  const [editable, setEditable] = useState<string[]>(() => user?.editableMenuPaths
    ?? defaultEditableMenuPaths((user?.role ?? 'viewer') as MenuStaffRole, user?.menuPaths));
  const [usingDefaultEdits, setUsingDefaultEdits] = useState(user?.editableMenuPaths == null);
  const [localError, setLocalError] = useState('');

  const q = search.trim().toLocaleLowerCase('mn-MN');
  const results = useMemo(() => (employees.data ?? []).filter((e) => !q || e.name.toLocaleLowerCase('mn-MN').includes(q)), [employees.data, q]);
  const nameOf = (id: number) => employees.data?.find((e) => e.id === id)?.name ?? `Ажилтан #${id}`;
  const toggleId = (id: number) => setIds((cur) => cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);

  const menuRole = role as MenuStaffRole;
  const eligible = STAFF_MENUS;
  const effective = role === 'admin' && !selected.includes('/users') ? [...selected, '/users'] : selected;
  const effectiveMenuArg = usingDefaults ? null : effective;
  const effectiveEditable = useMemo(() => {
    if (role === 'admin') return [];
    return editable.filter(path => validEditableMenuSelection(menuRole, effectiveMenuArg, [path]));
  }, [role, menuRole, editable, effectiveMenuArg]);

  const changeRole = (next: User['role']) => {
    setRole(next);
    const nextMenus = usingDefaults ? defaultMenuPaths(next as MenuStaffRole) : (next === 'admin' && !selected.includes('/users') ? [...selected, '/users'] : selected);
    if (usingDefaults) setSelected(nextMenus);
    else if (next === 'admin') setSelected(nextMenus);
    if (usingDefaultEdits) setEditable(defaultEditableMenuPaths(next as MenuStaffRole, usingDefaults ? null : nextMenus));
    setLocalError('');
  };
  const toggleSection = (parent: string, key: string) => {
    setUsingDefaults(false);
    const path = sectionMenuPath(parent, key);
    setSelected(current => {
      const expanded = current.includes(parent)
        ? [...current.filter(p => p !== parent), ...STAFF_MENU_SECTIONS.filter(s => s.parent === parent).map(s => sectionMenuPath(parent, s.key))]
        : current;
      const next = expanded.includes(path) ? expanded.filter(p => p !== path) : [...expanded, path];
      if (!next.includes(path)) {
        const childActionPaths = STAFF_MENU_ACTIONS.filter(a => a.parent === parent && a.section === key).map(a => a.path as string);
        setEditable(cur => cur.filter(p => p !== path && p !== parent && !childActionPaths.includes(p)));
      }
      return next;
    });
  };
  const toggleActionPermission = (actionPath: StaffMenuActionPath) => {
    setUsingDefaultEdits(false);
    setEditable(cur => cur.includes(actionPath) ? cur.filter(p => p !== actionPath) : [...cur, actionPath]);
  };
  const toggleParentEdit = (parent: StaffMenuPath) => {
    setUsingDefaultEdits(false);
    const children = STAFF_MENU_SECTIONS.filter(s => s.parent === parent).map(s => sectionMenuPath(parent, s.key));
    setEditable(cur => {
      const hasParent = cur.includes(parent);
      const anyChild = children.some(c => cur.includes(c));
      if (hasParent || (children.length > 0 && !effective.includes(parent) && anyChild)) {
        return cur.filter(p => p !== parent && !children.includes(p));
      }
      if (effective.includes(parent)) {
        return [...cur.filter(p => !children.includes(p)), parent];
      }
      const accessibleChildren = children.filter(c => effective.includes(c));
      return [...cur.filter(p => p !== parent && !children.includes(p)), ...accessibleChildren];
    });
  };
  const toggleSectionEdit = (parent: StaffMenuPath, key: string) => {
    setUsingDefaultEdits(false);
    const path = sectionMenuPath(parent, key);
    const siblingPaths = STAFF_MENU_SECTIONS.filter(s => s.parent === parent)
      .map(s => sectionMenuPath(parent, s.key))
      .filter(p => effective.includes(parent) || effective.includes(p));
    setEditable(cur => {
      const expanded = cur.includes(parent)
        ? [...cur.filter(p => p !== parent), ...siblingPaths]
        : cur;
      return expanded.includes(path) ? expanded.filter(p => p !== path) : [...expanded, path];
    });
  };

  const pending = create.isPending || update.isPending;
  const serverError = creating ? create.error : update.error;
  const failed = creating ? create.isError : update.isError;
  const passwordTooShort = creating && (password.length < 8 || password.length > 128);
  const canSave = !!username.trim() && !passwordTooShort && !pending;

  const done = (saved: User, message: string) => {
    // Make immediate reopening use the saved selection, not the pre-refetch row.
    qc.setQueryData<User[]>(getListUsersQueryKey(), current => current
      ? current.some(item => item.id === saved.id)
        ? current.map(item => item.id === saved.id ? saved : item)
        : [...current, saved]
      : current);
    qc.invalidateQueries({ queryKey: getListUsersQueryKey() });
    qc.invalidateQueries({ queryKey: getListInventoryCustodiansQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAuthSessionQueryKey() });
    onSaved?.(message);
    onClose();
  };

  const save = () => {
    const menuPaths = usingDefaults ? null : effective;
    const editableMenuPaths = role === 'admin' || usingDefaultEdits ? null : effectiveEditable;
    if (!validMenuSelection(menuRole, menuPaths)) { setLocalError('Цэсийн сонголт буруу байна.'); return; }
    if (!validEditableMenuSelection(menuRole, menuPaths, editableMenuPaths)) { setLocalError('Засварлах эрхийн сонголт буруу байна.'); return; }
    setLocalError('');
    const common = {
      username: username.trim(),
      role,
      fullName: fullName.trim() || null,
      menuPaths,
      editableMenuPaths,
      ...(role === 'warehouse' ? { custodianEmployeeIds: ids } : {}),
    };
    if (creating) {
      create.mutate({ data: { ...common, password } }, { onSuccess: (u) => done(u, `${u.username} хэрэглэгч амжилттай үүслээ.`) });
    } else {
      update.mutate({ id: user.id, data: { ...common, ...(password ? { newPassword: password } : {}) } }, {
        onSuccess: (u) => done(u, `${common.username} хэрэглэгчийн мэдээлэл хадгалагдлаа. Тухайн хэрэглэгч дахин нэвтрэх шаардлагатай.`),
      });
    }
  };

  const labelCls = 'block space-y-1.5 text-xs font-semibold';
  return <Modal title={creating ? 'Хэрэглэгч нэмэх' : 'Хэрэглэгч засах'} detail={creating ? 'Нэвтрэх нэр, эрх, нууц үг болон харагдах цэсийг тохируулна.' : 'Шинэ нууц үгийг хоосон орхивол өөрчлөгдөхгүй.'} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (canSave) save(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelCls}>Нэвтрэх нэр<Input value={username} maxLength={80} onChange={(event) => setUsername(event.target.value)} autoComplete="off" data-testid="input-user-username" /></label>
        <label className={labelCls}>Бүтэн нэр<Input value={fullName} maxLength={120} onChange={(event) => setFullName(event.target.value)} placeholder="Заавал биш" data-testid="input-user-full-name" /></label>
      </div>
      <label className={labelCls}>Эрх<select value={role} onChange={(event) => changeRole(event.target.value as User['role'])} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" data-testid="select-user-role">{Object.entries(userRoleLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>

      {role === 'warehouse' && <div className="space-y-2 text-xs font-semibold">
        <p>Хариуцагч ажилчид</p>
        <div className="flex flex-wrap gap-1.5">{ids.length ? ids.map((id) => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1">{nameOf(id)}<button type="button" onClick={() => toggleId(id)} aria-label="Хасах" data-testid={`button-remove-custodian-${id}`}>×</button></span>) : <span className="font-normal text-muted-foreground">Сонгоогүй</span>}</div>
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ажилтны нэрээр хайх" data-testid="input-custodian-employee-search" />
        {employees.isLoading ? <LoadingBlock className="h-16" /> : employees.isError ? <div className="flex items-center justify-between rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive"><span>Ажилчдыг ачаалж чадсангүй.</span><button type="button" className="font-bold underline" onClick={() => employees.refetch()} data-testid="button-retry-custodian-employees">Дахин оролдох</button></div>
        : !results.length ? <p className="font-normal text-muted-foreground" data-testid="text-custodian-empty">Ажилтан олдсонгүй.</p>
        : <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border" data-testid="list-custodian-employee-results">{results.map((e) => <label key={e.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 font-normal hover:bg-secondary/40"><input type="checkbox" checked={ids.includes(e.id)} onChange={() => toggleId(e.id)} data-testid={`checkbox-custodian-employee-${e.id}`} />{e.name}<span className="ml-auto text-muted-foreground">{e.role}</span></label>)}</div>}
        <span className="block font-normal text-muted-foreground">Худалдан авалт, зарлагын Хариуцагч жагсаалтад харагдана. Сонголт хайлтаар алдагдахгүй.</span>
      </div>}

      <fieldset className="space-y-2 rounded-xl border border-border p-3 text-xs" data-testid="group-user-menus">
        <legend className="px-1 font-semibold">Нээх модуль ба засварлах эрх</legend>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground">{role === 'admin' ? 'Админ эрх нь нээсэн бүх модульд бүрэн засварлах эрхтэй.' : 'Нээсэн модуль бүрт «Харах» эсвэл «Засварлах» (нэмэх, засах, устгах хүсэлт илгээх) эрхийг тохируулна.'}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => {
            const defaults = defaultMenuPaths(menuRole);
            setSelected(defaults);
            setUsingDefaults(true);
            setEditable(defaultEditableMenuPaths(menuRole));
            setUsingDefaultEdits(true);
          }} data-testid="button-reset-user-menus">Үндсэн эрх рүү буцаах</Button>
        </div>
        <div className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2">{eligible.map((m) => {
          const locked = role === 'admin' && m.path === '/users';
          const children = STAFF_MENU_SECTIONS.filter(s => s.parent === m.path);
          const parentOpened = locked || effective.includes(m.path);
          const anyChildOpened = children.some(c => effective.includes(sectionMenuPath(m.path, c.key)));
          const supportsEdit = role !== 'admin' && !NON_EDITABLE_MENU_PATHS.includes(m.path);
          const parentEditable = effectiveEditable.includes(m.path)
            || (children.length > 0 && !effective.includes(m.path) && children.some(c => effectiveEditable.includes(sectionMenuPath(m.path, c.key))));
          const slug = m.path === '/' ? 'home' : m.path.slice(1).replace(/\//g, '-');
          return <div key={m.path} className="rounded-md py-0.5"><div className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-secondary/40"><label className="flex flex-1 cursor-pointer items-center gap-2 font-normal">
            <input type="checkbox" checked={parentOpened} disabled={locked} onChange={() => {
              setUsingDefaults(false);
              setSelected(cur => {
                const next = cur.includes(m.path)
                  ? cur.filter(p => p !== m.path && !children.some(s => p === sectionMenuPath(m.path, s.key)))
                  : [...cur.filter(p => !children.some(s => p === sectionMenuPath(m.path, s.key))), m.path];
                if (!next.includes(m.path)) {
                  const parentActionPaths = STAFF_MENU_ACTIONS.filter(a => a.parent === m.path).map(a => a.path as string);
                  setEditable(e => e.filter(p => p !== m.path && !children.some(s => p === sectionMenuPath(m.path, s.key)) && !parentActionPaths.includes(p)));
                }
                return next;
              });
            }} data-testid={`checkbox-user-menu-${slug}`} />
            <span>{m.label}</span>
          </label>
          {locked ? <span className="text-[10px] text-muted-foreground">Заавал</span>
            : supportsEdit && (parentOpened || anyChildOpened) ? <button type="button" onClick={() => toggleParentEdit(m.path)} className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors ${parentEditable ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}`} data-testid={`toggle-user-edit-${slug}`}>{parentEditable ? 'Засварлах' : 'Харах'}</button>
            : role !== 'admin' && parentOpened ? <span className="text-[10px] text-muted-foreground">Харах</span> : null}
          </div>{children.map(child => {
            const childPath = sectionMenuPath(m.path, child.key);
            const childOpened = parentOpened || effective.includes(childPath);
            const childEditable = effectiveEditable.includes(m.path) || effectiveEditable.includes(childPath);
            const childActions = STAFF_MENU_ACTIONS.filter(a => a.parent === m.path && a.section === child.key);
            return <div key={child.key}><div className="ml-5 flex items-center gap-2 rounded-md px-2 py-1 text-muted-foreground hover:bg-secondary/40"><label className="flex flex-1 cursor-pointer items-center gap-2 font-normal">
              <input type="checkbox" checked={childOpened}
                onChange={() => toggleSection(m.path, child.key)} data-testid={`checkbox-user-section-${m.path.slice(1)}-${child.key}`} />{child.label}
            </label>
            {supportsEdit && childOpened && <button type="button" onClick={() => toggleSectionEdit(m.path, child.key)} className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors ${childEditable ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}`} data-testid={`toggle-user-edit-section-${m.path.slice(1)}-${child.key}`}>{childEditable ? 'Засварлах' : 'Харах'}</button>}
            </div>{supportsEdit && childOpened && childActions.map(action => {
              const actionGranted = effectiveEditable.includes(action.path);
              return <div key={action.path} className="ml-10 flex items-center gap-2 rounded-md px-2 py-1 text-muted-foreground hover:bg-secondary/40">
                <label className="flex flex-1 cursor-pointer items-center gap-2 text-[11px] font-normal">
                  <input type="checkbox" checked={actionGranted} onChange={() => toggleActionPermission(action.path)} data-testid={`checkbox-user-action-${m.path.slice(1)}-${child.key}-payment`} />
                  <span>{action.label}</span>
                </label>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${actionGranted ? 'bg-emerald-600 text-white' : 'bg-secondary text-muted-foreground'}`}>{actionGranted ? 'Зөвшөөрсөн' : 'Үгүй'}</span>
              </div>;
            })}</div>;
          })}</div>;
        })}</div>
        {effective.length === 0 && <p className="rounded-lg bg-accent/25 px-3 py-2 font-semibold" data-testid="text-user-menus-empty">Цэс сонгоогүй тул энэ хэрэглэгчид нээгдэх цэс байхгүй.</p>}
      </fieldset>

      <label className={labelCls}>{creating ? 'Нууц үг' : 'Шинэ нууц үг'}<Input type="password" value={password} maxLength={128} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" placeholder={creating ? '8-128 тэмдэгт' : 'Хоосон бол өөрчлөхгүй'} data-testid="input-user-new-password" /><span className="block font-normal text-muted-foreground">{creating ? 'Дор хаяж 8 тэмдэгт. Хадгалсан нууц үг хэзээ ч харагдахгүй.' : 'Хоосон орхивол нууц үг хэвээр үлдэнэ.'}</span></label>
      {!creating && <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground" data-testid="text-user-relogin-note">Хадгалсны дараа тухайн хэрэглэгчийн нэвтрэлт хүчингүй болно. Тэд дахин нэвтрэх шаардлагатай.</p>}
      {(failed || localError) && <p className="text-xs font-semibold text-destructive" role="alert" data-testid="text-user-form-error">{localError || errorMessage(serverError, creating)}</p>}
      <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={onClose}>Болих</Button><Button type="submit" disabled={!canSave} data-testid="button-save-user">{pending ? 'Хадгалж байна...' : creating ? 'Үүсгэх' : 'Хадгалах'}</Button></div>
    </form>
  </Modal>;
}
