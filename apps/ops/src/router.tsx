import { createBrowserRouter, Navigate } from 'react-router'
import { DevApiPage, DevErrorsPage, DevOverviewPage, DevPageSpeedPage, DevServerPage, DevSystemsPage } from '@boon/dev-dashboard'
import { Layout } from './components/Layout.tsx'
import { RequireAccess } from './components/NoAccess.tsx'
import { isDeveloper } from './lib/access.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { ChangePasswordPage } from './pages/account/ChangePasswordPage.tsx'
import { ApprovalsPage } from './pages/attendance/ApprovalsPage.tsx'
import { AttendanceReportPage } from './pages/attendance/AttendanceReportPage.tsx'
import { StaffAttendancePage } from './pages/attendance/StaffAttendancePage.tsx'
import { CustomerDetailPage } from './pages/customers/CustomerDetailPage.tsx'
import { CustomersPage } from './pages/customers/CustomersPage.tsx'
import { OpsDashboardPage } from './pages/dashboard/OpsDashboardPage.tsx'
import { CashReportPage } from './pages/reports/CashReportPage.tsx'
import { ReportsPage } from './pages/reports/ReportsPage.tsx'
import { RolesPage } from './pages/roles/RolesPage.tsx'
import { AuditLogPage } from './pages/settings/AuditLogPage.tsx'
import { PosSettingsPage } from './pages/settings/PosSettingsPage.tsx'
import { ServiceSettingsPage } from './pages/settings/ServiceSettingsPage.tsx'
import { VaultPage } from './pages/settings/VaultPage.tsx'

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <CustomersPage /> },
      { path: 'dashboard', element: <OpsDashboardPage /> },
      { path: 'customers', element: <CustomersPage /> },
      { path: 'customers/:id', element: <CustomerDetailPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'reports/cash', element: <CashReportPage /> },
      { path: 'staff', element: <Navigate to="/roles" replace /> },
      { path: 'attendance', element: <ApprovalsPage /> },
      { path: 'attendance/report', element: <AttendanceReportPage /> },
      { path: 'attendance/staff/:id', element: <StaffAttendancePage /> },
      { path: 'settings/pos', element: <PosSettingsPage /> },
      {
        // Roles, settings & security and the developer dashboard are DEVELOPER only (the API enforces the same).
        element: <RequireAccess allowed={isDeveloper} />,
        children: [
          { path: 'roles', element: <RolesPage /> },
          { path: 'settings', element: <ServiceSettingsPage /> },
          { path: 'settings/vault', element: <VaultPage /> },
          { path: 'settings/audit', element: <AuditLogPage /> },
          { path: 'developer', element: <DevOverviewPage /> },
          { path: 'developer/systems', element: <DevSystemsPage /> },
          { path: 'developer/page-speed', element: <DevPageSpeedPage /> },
          { path: 'developer/api', element: <DevApiPage /> },
          { path: 'developer/server', element: <DevServerPage /> },
          { path: 'developer/errors', element: <DevErrorsPage /> },
        ],
      },
      { path: 'account/password', element: <ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
