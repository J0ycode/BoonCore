import { createBrowserRouter } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { RequireAccess } from './components/NoAccess.tsx'
import { canManageStock } from './lib/access.ts'
import { canManagePurchases } from './lib/purchases.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { ChangePasswordPage } from './pages/account/ChangePasswordPage.tsx'
import { AttendancePage } from './pages/attendance/AttendancePage.tsx'
import { InventoryPage } from './pages/inventory/InventoryPage.tsx'
import { LocationsPage } from './pages/inventory/LocationsPage.tsx'
import { LowStockPage } from './pages/inventory/LowStockPage.tsx'
import { MovementsPage } from './pages/inventory/MovementsPage.tsx'
import { TransferDetailPage } from './pages/inventory/TransferDetailPage.tsx'
import { TransfersPage } from './pages/inventory/TransfersPage.tsx'
import { ProductEditPage } from './pages/products/ProductEditPage.tsx'
import { ProductsPage } from './pages/products/ProductsPage.tsx'
import { PurchaseBillPage } from './pages/purchases/PurchaseBillPage.tsx'
import { PurchaseBillsPage } from './pages/purchases/PurchaseBillsPage.tsx'
import { SuppliersPage } from './pages/purchases/SuppliersPage.tsx'

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <InventoryPage /> },
      { path: 'low-stock', element: <LowStockPage /> },
      {
        element: <RequireAccess allowed={canManageStock} />,
        children: [
          { path: 'transfers', element: <TransfersPage /> },
          { path: 'transfers/:id', element: <TransferDetailPage /> },
          { path: 'movements', element: <MovementsPage /> },
          { path: 'locations', element: <LocationsPage /> },
          { path: 'products', element: <ProductsPage /> },
          { path: 'products/new', element: <ProductEditPage /> },
          { path: 'products/:id', element: <ProductEditPage /> },
        ],
      },
      {
        element: <RequireAccess allowed={canManagePurchases} />,
        children: [
          { path: 'purchase-bills', element: <PurchaseBillsPage /> },
          { path: 'purchase-bills/suppliers', element: <SuppliersPage /> },
          { path: 'purchase-bills/:id', element: <PurchaseBillPage /> },
        ],
      },
      { path: 'attendance', element: <AttendancePage /> },
      { path: 'account/password', element: <ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
