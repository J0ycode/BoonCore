import { lazyPage } from '@boon/ui'

/** Every page in its own chunk; nav links preload them on hover, focus or touch. */
export const pages = {
  ChangePasswordPage: lazyPage(() => import('./pages/account/ChangePasswordPage.tsx'), 'ChangePasswordPage'),
  AttendancePage: lazyPage(() => import('./pages/attendance/AttendancePage.tsx'), 'AttendancePage'),
  NotificationsPage: lazyPage(() => import('./pages/stock/NotificationsPage.tsx'), 'NotificationsPage'),
  StockPage: lazyPage(() => import('./pages/stock/StockPage.tsx'), 'StockPage'),
  VerifyPage: lazyPage(() => import('./pages/stock/VerifyPage.tsx'), 'VerifyPage'),
  DamagedPage: lazyPage(() => import('./pages/damaged/DamagedPage.tsx'), 'DamagedPage'),
  CustomersPage: lazyPage(() => import('./pages/customers/CustomersPage.tsx'), 'CustomersPage'),
  CustomerDetailPage: lazyPage(() => import('./pages/customers/CustomerDetailPage.tsx'), 'CustomerDetailPage'),
  DayClosePage: lazyPage(() => import('./pages/day/DayClosePage.tsx'), 'DayClosePage'),
  EditBillPage: lazyPage(() => import('./pages/sales/EditBillPage.tsx'), 'EditBillPage'),
  ReceiptPage: lazyPage(() => import('./pages/sales/ReceiptPage.tsx'), 'ReceiptPage'),
  SalesPage: lazyPage(() => import('./pages/sales/SalesPage.tsx'), 'SalesPage'),
}

/** Nav path to the chunk it opens. */
export const preloads: Record<string, () => unknown> = {
  '/stock': pages.StockPage.preload,
  '/stock-verification': pages.VerifyPage.preload,
  '/damaged': pages.DamagedPage.preload,
  '/sales': pages.SalesPage.preload,
  '/attendance': pages.AttendancePage.preload,
  '/day': pages.DayClosePage.preload,
  '/customers': pages.CustomersPage.preload,
  '/notifications': pages.NotificationsPage.preload,
}
