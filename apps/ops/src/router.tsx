import { createBrowserRouter, Navigate } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { pages as P } from './pages.ts'
import { RequireAccess } from './components/NoAccess.tsx'
import { isDeveloper } from './lib/access.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/reports" replace /> },
      { path: 'dashboard', element: <P.OpsDashboardPage /> },
      { path: 'customers', element: <P.CustomersPage /> },
      { path: 'customers/:id', element: <P.CustomerDetailPage /> },
      { path: 'reports', element: <P.ReportsPage /> },
      { path: 'reports/cash', element: <P.CashReportPage /> },
      { path: 'reports/day-close', element: <P.DayClosePage /> },
      { path: 'reports/staff', element: <P.StaffPerformancePage /> },
      { path: 'bills', element: <P.BillsPage /> },
      { path: 'bills/:orderNo', element: <P.BillDetailPage /> },
      { path: 'staff', element: <Navigate to="/roles" replace /> },
      { path: 'attendance', element: <P.ApprovalsPage /> },
      { path: 'attendance/report', element: <P.AttendanceReportPage /> },
      { path: 'attendance/staff/:id', element: <P.StaffAttendancePage /> },
      { path: 'shop-access', element: <P.ShopAccessPage /> },
      { path: 'settings/pos', element: <P.PosSettingsPage /> },
      // Owner and developer (the API allows access.full).
      { path: 'settings/daily-email', element: <P.DailyEmailPage /> },
      { path: 'settings/backups', element: <P.BackupsPage /> },
      { path: 'settings/uptime', element: <P.UptimePage /> },
      { path: 'settings/testers', element: <P.TestersPage /> },
      { path: 'settings/widgets', element: <P.WidgetKeysPage /> },
      {
        // Roles, settings & security and the developer dashboard are DEVELOPER only (the API enforces the same).
        element: <RequireAccess allowed={isDeveloper} />,
        children: [
          { path: 'roles', element: <P.RolesPage /> },
          { path: 'settings', element: <P.ServiceSettingsPage /> },
          { path: 'settings/vault', element: <P.VaultPage /> },
          { path: 'settings/audit', element: <P.AuditLogPage /> },
          { path: 'developer', element: <P.DevOverviewPage /> },
          { path: 'developer/systems', element: <P.DevSystemsPage /> },
          { path: 'developer/page-speed', element: <P.DevPageSpeedPage /> },
          { path: 'developer/api', element: <P.DevApiPage /> },
          { path: 'developer/server', element: <P.DevServerPage /> },
          { path: 'developer/errors', element: <P.DevErrorsPage /> },
          { path: 'developer/releases', element: <P.ReleasesPage /> },
        ],
      },
      { path: 'account/password', element: <P.ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
],
  // "/" on the live hosts; "/<app>/" on the one-host test site (VITE_STAGING=1, see vite.config.ts).
  { basename: import.meta.env.BASE_URL },
)
