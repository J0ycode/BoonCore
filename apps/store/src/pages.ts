import { lazyPage } from '@boon/ui'

/** Every page in its own chunk; nav links preload them on hover, focus or touch. */
export const pages = {
  attendance: lazyPage(() => import('./pages/attendance/AttendancePage.tsx'), 'AttendancePage'),
  changePassword: lazyPage(() => import('./pages/account/ChangePasswordPage.tsx'), 'ChangePasswordPage'),
  importStock: lazyPage(() => import('./pages/products/ImportStockPage.tsx'), 'ImportStockPage'),
  inventory: lazyPage(() => import('./pages/inventory/InventoryPage.tsx'), 'InventoryPage'),
  labelPrint: lazyPage(() => import('./pages/labels/LabelPrintPage.tsx'), 'LabelPrintPage'),
  labels: lazyPage(() => import('./pages/labels/LabelsPage.tsx'), 'LabelsPage'),
  locations: lazyPage(() => import('./pages/inventory/LocationsPage.tsx'), 'LocationsPage'),
  lowStock: lazyPage(() => import('./pages/inventory/LowStockPage.tsx'), 'LowStockPage'),
  damaged: lazyPage(() => import('./pages/damaged/DamagedPage.tsx'), 'DamagedPage'),
  movements: lazyPage(() => import('./pages/inventory/MovementsPage.tsx'), 'MovementsPage'),
  onlineOrder: lazyPage(() => import('./pages/orders/OnlineOrderPage.tsx'), 'OnlineOrderPage'),
  onlineOrders: lazyPage(() => import('./pages/orders/OnlineOrdersPage.tsx'), 'OnlineOrdersPage'),
  notifications: lazyPage(() => import('./pages/requests/NotificationsPage.tsx'), 'StoreNotificationsPage'),
  productEdit: lazyPage(() => import('./pages/products/ProductEditPage.tsx'), 'ProductEditPage'),
  products: lazyPage(() => import('./pages/products/ProductsPage.tsx'), 'ProductsPage'),
  addProducts: lazyPage(() => import('./pages/products/AddProductsPage.tsx'), 'AddProductsPage'),
  purchaseReturns: lazyPage(() => import('./pages/purchases/PurchaseReturnsPage.tsx'), 'PurchaseReturnsPage'),
  purchaseReturn: lazyPage(() => import('./pages/purchases/PurchaseReturnPage.tsx'), 'PurchaseReturnPage'),
  purchaseBill: lazyPage(() => import('./pages/purchases/PurchaseBillPage.tsx'), 'PurchaseBillPage'),
  purchaseBills: lazyPage(() => import('./pages/purchases/PurchaseBillsPage.tsx'), 'PurchaseBillsPage'),
  returnRequest: lazyPage(() => import('./pages/requests/ReturnRequestPage.tsx'), 'ReturnRequestPage'),
  suppliers: lazyPage(() => import('./pages/purchases/SuppliersPage.tsx'), 'SuppliersPage'),
  transferDetail: lazyPage(() => import('./pages/inventory/TransferDetailPage.tsx'), 'TransferDetailPage'),
  transfers: lazyPage(() => import('./pages/inventory/TransfersPage.tsx'), 'TransfersPage'),
}

/** Nav path to the chunk it opens. */
export const preloads: Record<string, () => unknown> = {
  '/': pages.inventory.preload,
  '/low-stock': pages.lowStock.preload,
  '/damaged': pages.damaged.preload,
  '/products': pages.products.preload,
  '/products/import': pages.importStock.preload,
  '/labels': pages.labels.preload,
  '/transfers': pages.transfers.preload,
  '/transfers/return-request': pages.returnRequest.preload,
  '/movements': pages.movements.preload,
  '/locations': pages.locations.preload,
  '/notifications': pages.notifications.preload,
  '/online-orders': pages.onlineOrders.preload,
  '/purchase-bills': pages.purchaseBills.preload,
  '/purchase-bills/returns': pages.purchaseReturns.preload,
  '/attendance': pages.attendance.preload,
}
