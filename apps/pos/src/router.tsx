import { createBrowserRouter, Navigate, useParams } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { ChangePasswordPage } from './pages/account/ChangePasswordPage.tsx'
import { AttendancePage } from './pages/attendance/AttendancePage.tsx'
import { NotificationsPage } from './pages/stock/NotificationsPage.tsx'
import { StockPage } from './pages/stock/StockPage.tsx'
import { DayClosePage } from './pages/day/DayClosePage.tsx'
import { ReceiptPage } from './pages/sales/ReceiptPage.tsx'
import { SalesPage } from './pages/sales/SalesPage.tsx'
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
      { path: 'sales', element: <SalesPage /> },
      { path: 'sales/:orderNo/return', element: <ReturnRedirect /> },
      { path: 'receipt/:orderNo', element: <ReceiptPage /> },
      { path: 'day', element: <DayClosePage /> },
      { path: 'stock', element: <StockPage /> },
      { path: 'notifications', element: <NotificationsPage /> },
      { path: 'attendance', element: <AttendancePage /> },
      { path: 'account/password', element: <ChangePasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
