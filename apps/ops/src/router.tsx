import { createBrowserRouter } from 'react-router'
import { DevApiPage, DevErrorsPage, DevOverviewPage, DevPageSpeedPage, DevServerPage, DevSystemsPage } from '@boon/dev-dashboard'
import { Layout } from './components/Layout.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { ChangePasswordPage } from './pages/account/ChangePasswordPage.tsx'
import { CustomerDetailPage } from './pages/customers/CustomerDetailPage.tsx'
import { CustomersPage } from './pages/customers/CustomersPage.tsx'
import { ReportsPage } from './pages/reports/ReportsPage.tsx'
import { AuditLogPage } from './pages/settings/AuditLogPage.tsx'
import { ServiceSettingsPage } from './pages/settings/ServiceSettingsPage.tsx'
import { VaultPage } from './pages/settings/VaultPage.tsx'
import { StaffPage } from './pages/staff/StaffPage.tsx'

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <CustomersPage /> },
      { path: 'customers', element: <CustomersPage /> },
      { path: 'customers/:id', element: <CustomerDetailPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'staff', element: <StaffPage /> },
      { path: 'settings', element: <ServiceSettingsPage /> },
      { path: 'settings/vault', element: <VaultPage /> },
      { path: 'settings/audit', element: <AuditLogPage /> },
      { path: 'developer', element: <DevOverviewPage /> },
      { path: 'developer/systems', element: <DevSystemsPage /> },
      { path: 'developer/page-speed', element: <DevPageSpeedPage /> },
      { path: 'developer/api', element: <DevApiPage /> },
      { path: 'developer/server', element: <DevServerPage /> },
      { path: 'developer/errors', element: <DevErrorsPage /> },
      { path: 'account/password', element: <ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
