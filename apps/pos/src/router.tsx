import { createBrowserRouter, Navigate, useParams } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { pages as P } from './pages.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { TillPage } from './pages/till/TillPage.tsx'

/** Returns and exchanges happen in the till workspace; old links open it in return mode for that bill. */
function ReturnRedirect() {
  const { orderNo = '' } = useParams()
  return <Navigate to={`/?return=${encodeURIComponent(orderNo)}`} replace />
}

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <TillPage /> },
      { path: 'sales', element: <P.SalesPage /> },
      { path: 'sales/:orderNo/return', element: <ReturnRedirect /> },
      { path: 'sales/:orderNo/edit', element: <P.EditBillPage /> },
      { path: 'receipt/:orderNo', element: <P.ReceiptPage /> },
      { path: 'day', element: <P.DayClosePage /> },
      { path: 'customers', element: <P.CustomersPage /> },
      { path: 'customers/:id', element: <P.CustomerDetailPage /> },
      { path: 'stock', element: <P.StockPage /> },
      { path: 'stock-verification', element: <P.VerifyPage /> },
      { path: 'damaged', element: <P.DamagedPage /> },
      { path: 'notifications', element: <P.NotificationsPage /> },
      { path: 'attendance', element: <P.AttendancePage /> },
      { path: 'account/password', element: <P.ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
],
  // "/" on the live hosts; "/<app>/" on the one-host test site (VITE_STAGING=1, see vite.config.ts).
  { basename: import.meta.env.BASE_URL },
)
