import { Suspense } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { PageSkeleton } from '@boon/ui'
import { Layout } from './components/Layout.tsx'
import { RequireAccess } from './components/NoAccess.tsx'
import { canManageStock } from './lib/access.ts'
import { canManagePurchases } from './lib/purchases.ts'
import { pages } from './pages.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'

const P = pages

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  // Print-only window (no app chrome): reads the job the Print labels page left in localStorage.
  { path: 'labels/print', element: <Suspense fallback={<PageSkeleton />}><P.labelPrint /></Suspense> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <P.inventory /> },
      { path: 'low-stock', element: <P.lowStock /> },
      { path: 'damaged', element: <P.damaged /> },
      {
        element: <RequireAccess allowed={canManageStock} />,
        children: [
          { path: 'transfers', element: <P.transfers /> },
          { path: 'transfers/return-request', element: <P.returnRequest /> },
          { path: 'transfers/:id', element: <P.transferDetail /> },
          { path: 'notifications', element: <P.notifications /> },
          // Return requests moved to Transfers; old links and bookmarks land on the same form.
          { path: 'notifications/return-request', element: <Navigate to="/transfers/return-request" replace /> },
          { path: 'movements', element: <P.movements /> },
          { path: 'locations', element: <P.locations /> },
          { path: 'products', element: <P.products /> },
          { path: 'products/new', element: <P.productEdit /> },
          { path: 'products/add', element: <P.addProducts /> },
          { path: 'products/import', element: <P.importStock /> },
          { path: 'products/:id', element: <P.productEdit /> },
          { path: 'labels', element: <P.labels /> },
          // Pack and ship website orders: store staff, owner, developer (shop STAFF never; the API refuses them too).
          { path: 'online-orders', element: <P.onlineOrders /> },
          { path: 'online-orders/:orderNo', element: <P.onlineOrder /> },
        ],
      },
      {
        element: <RequireAccess allowed={canManagePurchases} />,
        children: [
          { path: 'purchase-bills', element: <P.purchaseBills /> },
          { path: 'purchase-bills/suppliers', element: <P.suppliers /> },
          { path: 'purchase-bills/returns', element: <P.purchaseReturns /> },
          { path: 'purchase-bills/returns/:id', element: <P.purchaseReturn /> },
          { path: 'purchase-bills/:id', element: <P.purchaseBill /> },
        ],
      },
      { path: 'attendance', element: <P.attendance /> },
      { path: 'account/password', element: <P.changePassword /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
],
  // "/" on the live hosts; "/<app>/" on the one-host test site (VITE_STAGING=1, see vite.config.ts).
  { basename: import.meta.env.BASE_URL },
)
