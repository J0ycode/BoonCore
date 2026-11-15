import { createBrowserRouter } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { RequireAccess } from './components/NoAccess.tsx'
import { canManageStock } from './lib/access.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { ChangePasswordPage } from './pages/account/ChangePasswordPage.tsx'
import { InventoryPage } from './pages/inventory/InventoryPage.tsx'
import { LocationsPage } from './pages/inventory/LocationsPage.tsx'
import { LowStockPage } from './pages/inventory/LowStockPage.tsx'
import { MovementsPage } from './pages/inventory/MovementsPage.tsx'
import { TransferDetailPage } from './pages/inventory/TransferDetailPage.tsx'
import { TransfersPage } from './pages/inventory/TransfersPage.tsx'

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
        ],
      },
      { path: 'account/password', element: <ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
