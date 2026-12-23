import { Suspense, useEffect, useRef } from 'react';
import { accessibleMenuPaths, menuForPage, visibleMenuPaths } from '@workspace/api-zod/staff-menu-policy';
import { getGetAuthSessionQueryKey } from '@workspace/api-client-react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { LoadingBlock } from '@/components/ui-primitives';
import { AppShell } from '@/components/AppShell';
import { Dashboard } from '@/pages/Dashboard';
import { AttendanceDevice } from '@/pages/AttendanceDevice';
import { HrLogin } from '@/pages/HrLogin';
import NotFound from '@/pages/not-found';
import { lazyNamed } from '@/lib/lazy-route';
import { useGetAuthSession, useLogoutHrManager } from '@workspace/api-client-react';
import { canEditMenu, canOpenMenuPage, menuLandingHref } from '@workspace/api-zod/staff-menu-policy';
import { Route, Switch, useLocation, useSearch, Router as WouterRouter } from 'wouter';

const Employees = lazyNamed(() => import('@/pages/Employees'), 'Employees');
const AttendancePage = lazyNamed(() => import('@/pages/Attendance'), 'AttendancePage');
const AttendanceDevices = lazyNamed(() => import('@/pages/AttendanceDevices'), 'AttendanceDevices');
const HourBalance = lazyNamed(() => import('@/pages/HourBalance'), 'HourBalance');
const Payroll = lazyNamed(() => import('@/pages/Payroll'), 'Payroll');
const Cash = lazyNamed(() => import('@/pages/Cash'), 'Cash');
const BankTransactions = lazyNamed(() => import('@/pages/Cash'), 'BankTransactions');
const BankTransactionJournalReview = lazyNamed(() => import('@/pages/BankTransactionJournalReview'), 'BankTransactionJournalReview');
const Inventory = lazyNamed(() => import('@/pages/Inventory'), 'Inventory');
const FixedAssets = lazyNamed(() => import('@/pages/FixedAssets'), 'FixedAssets');
const Meals = lazyNamed(() => import('@/pages/Meals'), 'Meals');
const MealSchedule = lazyNamed(() => import('@/pages/MealSchedule'), 'MealSchedule');
const MealCounts = lazyNamed(() => import('@/pages/MealCounts'), 'MealCounts');
const OperatingExpenses = lazyNamed(() => import('@/pages/OperatingExpenses'), 'OperatingExpenses');
const Journal = lazyNamed(() => import('@/pages/Journal'), 'Journal');
const JournalNew = lazyNamed(() => import('@/pages/Journal'), 'JournalNew');
const Balance = lazyNamed(() => import('@/pages/Balance'), 'Balance');
const ArAp = lazyNamed(() => import('@/pages/ArAp'), 'ArAp');
const PublicHolidays = lazyNamed(() => import('@/pages/PublicHolidays'), 'PublicHolidays');
const PayrollSettings = lazyNamed(() => import('@/pages/PayrollSettings'), 'PayrollSettings');
const DeletionRequests = lazyNamed(() => import('@/pages/DeletionRequests'), 'DeletionRequests');
const UserSettings = lazyNamed(() => import('@/pages/settings/UserSettings'), 'UserSettings');
const ChartOfAccountsSettings = lazyNamed(() => import('@/pages/settings/ChartOfAccountsSettings'), 'ChartOfAccountsSettings');
const UnclearTransactionsSettings = lazyNamed(() => import('@/pages/settings/UnclearTransactionsSettings'), 'UnclearTransactionsSettings');

function UsersRoute() {
  return (
    <UserSettings
      UnclearTransactionsSettings={UnclearTransactionsSettings}
      ChartOfAccountsSettings={ChartOfAccountsSettings}
    />
  );
}

function PageLoadingFallback() {
  return (
    <div className="space-y-4 py-2" role="status" aria-label="Хуудас ачаалж байна" data-testid="route-loading-fallback">
      <LoadingBlock className="h-10 w-64" />
      <LoadingBlock className="h-32 w-full" />
      <LoadingBlock className="h-48 w-full" />
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

function Router() {
  const [location] = useLocation();
  const [, navigate] = useLocation();
  const search = useSearch();
  const session = useGetAuthSession({ query: { queryKey: getGetAuthSessionQueryKey(), refetchOnMount: 'always', refetchInterval: 5 * 60_000 } });
  const logout = useLogoutHrManager();
  // Keep this frontend-compatible while the generated client catches up with the API role.
  const sessionRole = session.data?.authenticated ? String(session.data.role) : '';
  const role = ['hr', 'admin', 'accountant', 'warehouse', 'viewer', 'technologist'].includes(sessionRole)
    ? sessionRole as 'hr' | 'admin' | 'accountant' | 'warehouse' | 'viewer' | 'technologist'
    : null;
  const menuPaths = session.data?.menuPaths;
  const allowed = role ? accessibleMenuPaths(role, menuPaths) : [];
  const visible = role ? visibleMenuPaths(role, menuPaths) : [];
  const landingByRole = { admin: '/', hr: '/employees', accountant: '/hour-balance', warehouse: '/inventory', viewer: '/employees', technologist: '/meals' } as const;
  const editableMenuPaths = session.data?.editableMenuPaths;
  const canCreateArAp = !!role && canEditMenu(role, menuPaths, editableMenuPaths, '/ar-ap');
  const canCreateJournal = !!role && canEditMenu(role, menuPaths, editableMenuPaths, '/journal');
  const preferred = role ? landingByRole[role] : '/';
  const landingPath = visible.find(path => path === preferred) ?? visible[0];
  const landing = landingPath ? menuLandingHref(landingPath, menuPaths) : undefined;
  const currentMenu = menuForPage(location);
  const journalWritePage = location === '/journal/new';
  const pageAllowed = !!currentMenu && allowed.includes(currentMenu)
    && !!role && canOpenMenuPage(role, menuPaths, location, search)
    && (!journalWritePage || canCreateJournal);
  const previousIdentity = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!session.data) return;
    const identity = session.data.authenticated ? session.data.id : null;
    if (previousIdentity.current !== undefined && previousIdentity.current !== identity) {
      queryClient.removeQueries({ predicate: query => query.queryKey[0] !== getGetAuthSessionQueryKey()[0] });
    }
    previousIdentity.current = identity;
  }, [session.data?.authenticated, session.data?.id]);
  useEffect(() => {
    if (location === '/attendance/device' || !role || !landing) return;
    if (!pageAllowed && (currentMenu || role !== 'admin')) navigate(landing, { replace: true });
  }, [location, navigate, role, landing, pageAllowed, currentMenu]);
  if (location === '/attendance/device') return <ErrorBoundary resetKey={location}><AttendanceDevice /></ErrorBoundary>;
  if (session.isLoading) return <div className="grid min-h-[100dvh] place-items-center"><LoadingBlock className="size-12" /></div>;
  if (!role) return <HrLogin />;
  const signOut = () => logout.mutate(undefined, { onSuccess: () => { queryClient.clear(); navigate('/'); } });
  if (!visible.length) return <AppShell role={role} menuPaths={menuPaths} navigationScope={session.data?.id} onLogout={signOut}>
    <div className="rounded-2xl border border-border bg-card p-6" data-testid="no-accessible-menus">
      <h1 className="text-lg font-bold">Танд нээсэн цэс байхгүй байна</h1>
      <p className="mt-2 text-sm text-muted-foreground">Админд хандаж шаардлагатай цэсээ нээлгэнэ үү. Системээс гарах боломжтой.</p>
    </div>
  </AppShell>;
  if (currentMenu && !pageAllowed) return <LoadingBlock className="h-32" />;
  if (location === '/ar-ap') {
    return (
      <ErrorBoundary resetKey={location}>
        <AppShell role={role} menuPaths={menuPaths} navigationScope={session.data?.id} onLogout={signOut}>
          <Suspense fallback={<PageLoadingFallback />}>
            <ArAp canCreate={canCreateArAp} />
          </Suspense>
        </AppShell>
      </ErrorBoundary>
    );
  }
  if (location === '/journal/new' && canCreateJournal) {
    const account = new URLSearchParams(search).get('account');
    const initialAccountCode = account === '1200' || account === '2000' ? account : undefined;
    return (
      <ErrorBoundary resetKey={location}>
        <AppShell role={role} menuPaths={menuPaths} navigationScope={session.data?.id} onLogout={signOut}>
          <Suspense fallback={<PageLoadingFallback />}>
            <JournalNew initialAccountCode={initialAccountCode} onClose={() => navigate('/journal')} />
          </Suspense>
        </AppShell>
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary resetKey={location}>
      <AppShell role={role} menuPaths={menuPaths} navigationScope={session.data?.id} onLogout={signOut}>
        <Suspense fallback={<PageLoadingFallback />}>
          <Switch>
            <Route path="/" component={Dashboard} />
            <Route path="/employees" component={Employees} />
            <Route path="/attendance" component={AttendancePage} />
            <Route path="/attendance/devices" component={AttendanceDevices} />
            <Route path="/hour-balance" component={HourBalance} />
            <Route path="/payroll" component={Payroll} />
            <Route path="/cash" component={Cash} />
            <Route path="/bank-transactions" component={BankTransactions} />
            <Route path="/bank-transactions/journal-review" component={BankTransactionJournalReview} />
            <Route path="/inventory" component={Inventory} />
            <Route path="/fixed-assets" component={FixedAssets} />
            <Route path="/operating-expenses" component={OperatingExpenses} />
            <Route path="/journal" component={Journal} />
            <Route path="/balance" component={Balance} />
            <Route path="/meals" component={Meals} />
            <Route path="/meal-schedule" component={MealSchedule} />
            <Route path="/meal-counts" component={MealCounts} />
            <Route path="/payroll-settings" component={PayrollSettings} />
            <Route path="/public-holidays" component={PublicHolidays} />
            <Route path="/deletion-requests" component={DeletionRequests} />
            <Route path="/users" component={UsersRoute} />
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </AppShell>
    </ErrorBoundary>
  );
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
