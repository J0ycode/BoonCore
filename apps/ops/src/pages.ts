import { lazyPage } from '@boon/ui'

/** Every page in its own chunk; nav links preload them on hover, focus or touch. */
export const pages = {
  DevApiPage: lazyPage(() => import('@boon/dev-dashboard'), 'DevApiPage'),
  DevErrorsPage: lazyPage(() => import('@boon/dev-dashboard'), 'DevErrorsPage'),
  DevOverviewPage: lazyPage(() => import('@boon/dev-dashboard'), 'DevOverviewPage'),
  DevPageSpeedPage: lazyPage(() => import('@boon/dev-dashboard'), 'DevPageSpeedPage'),
  DevServerPage: lazyPage(() => import('@boon/dev-dashboard'), 'DevServerPage'),
  DevSystemsPage: lazyPage(() => import('@boon/dev-dashboard'), 'DevSystemsPage'),
  ChangePasswordPage: lazyPage(() => import('./pages/account/ChangePasswordPage.tsx'), 'ChangePasswordPage'),
  ApprovalsPage: lazyPage(() => import('./pages/attendance/ApprovalsPage.tsx'), 'ApprovalsPage'),
  AttendanceReportPage: lazyPage(() => import('./pages/attendance/AttendanceReportPage.tsx'), 'AttendanceReportPage'),
  StaffAttendancePage: lazyPage(() => import('./pages/attendance/StaffAttendancePage.tsx'), 'StaffAttendancePage'),
  CustomerDetailPage: lazyPage(() => import('./pages/customers/CustomerDetailPage.tsx'), 'CustomerDetailPage'),
  CustomersPage: lazyPage(() => import('./pages/customers/CustomersPage.tsx'), 'CustomersPage'),
  OpsDashboardPage: lazyPage(() => import('./pages/dashboard/OpsDashboardPage.tsx'), 'OpsDashboardPage'),
  CashReportPage: lazyPage(() => import('./pages/reports/CashReportPage.tsx'), 'CashReportPage'),
  ReportsPage: lazyPage(() => import('./pages/reports/ReportsPage.tsx'), 'ReportsPage'),
  RolesPage: lazyPage(() => import('./pages/roles/RolesPage.tsx'), 'RolesPage'),
  AuditLogPage: lazyPage(() => import('./pages/settings/AuditLogPage.tsx'), 'AuditLogPage'),
  PosSettingsPage: lazyPage(() => import('./pages/settings/PosSettingsPage.tsx'), 'PosSettingsPage'),
  ServiceSettingsPage: lazyPage(() => import('./pages/settings/ServiceSettingsPage.tsx'), 'ServiceSettingsPage'),
  DailyEmailPage: lazyPage(() => import('./pages/settings/DailyEmailPage.tsx'), 'DailyEmailPage'),
  BackupsPage: lazyPage(() => import('./pages/settings/BackupsPage.tsx'), 'BackupsPage'),
  UptimePage: lazyPage(() => import('./pages/settings/UptimePage.tsx'), 'UptimePage'),
  VaultPage: lazyPage(() => import('./pages/settings/VaultPage.tsx'), 'VaultPage'),
  ShopAccessPage: lazyPage(() => import('./pages/shop-access/ShopAccessPage.tsx'), 'ShopAccessPage'),
}

/** Nav path to the chunk it opens. */
export const preloads: Record<string, () => unknown> = {
  '/dashboard': pages.OpsDashboardPage.preload,
  '/': pages.CustomersPage.preload,
  '/reports': pages.ReportsPage.preload,
  '/reports/cash': pages.CashReportPage.preload,
  '/roles': pages.RolesPage.preload,
  '/attendance': pages.ApprovalsPage.preload,
  '/attendance/report': pages.AttendanceReportPage.preload,
  '/shop-access': pages.ShopAccessPage.preload,
  '/settings': pages.ServiceSettingsPage.preload,
  '/settings/vault': pages.VaultPage.preload,
  '/settings/pos': pages.PosSettingsPage.preload,
  '/settings/audit': pages.AuditLogPage.preload,
  '/settings/daily-email': pages.DailyEmailPage.preload,
  '/settings/backups': pages.BackupsPage.preload,
  '/settings/uptime': pages.UptimePage.preload,
  '/developer': pages.DevOverviewPage.preload,
}
