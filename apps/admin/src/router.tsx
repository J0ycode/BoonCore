import { createBrowserRouter } from 'react-router'
import { DevApiPage, DevErrorsPage, DevOverviewPage, DevPageSpeedPage, DevServerPage, DevSystemsPage } from '@boon/dev-dashboard'
import { HomeRoute } from './components/HomeRoute.tsx'
import { Layout } from './components/Layout.tsx'
import { RequireAccess } from './components/NoAccess.tsx'
import { canUse, type Area } from './lib/access.ts'
import { BannerEditPage } from './pages/content/BannerEditPage.tsx'
import { BannersPage } from './pages/content/BannersPage.tsx'
import { HomepagePage } from './pages/content/HomepagePage.tsx'
import { PageEditPage } from './pages/content/PageEditPage.tsx'
import { PagesListPage } from './pages/content/PagesListPage.tsx'
import { PostEditPage } from './pages/content/PostEditPage.tsx'
import { PostsListPage } from './pages/content/PostsListPage.tsx'
import { SectionEditPage } from './pages/content/SectionEditPage.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { OtpRequestsPage } from './pages/OtpRequestsPage.tsx'
import { ChangePasswordPage } from './pages/account/ChangePasswordPage.tsx'
import { OrderDetailPage } from './pages/orders/OrderDetailPage.tsx'
import { OrdersListPage } from './pages/orders/OrdersListPage.tsx'
import { SettingsPage } from './pages/settings/SettingsPage.tsx'
import { WebsiteStockPage } from './pages/inventory/WebsiteStockPage.tsx'
import { ProductEditPage } from './pages/products/ProductEditPage.tsx'
import { ProductsListPage } from './pages/products/ProductsListPage.tsx'

const guard = (area: Area) => <RequireAccess allowed={(user) => canUse(user, area)} />

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <HomeRoute /> },
      { path: 'account/password', element: <ChangePasswordPage /> },
      {
        element: guard('orders'),
        children: [
          { path: 'orders', element: <OrdersListPage /> },
          { path: 'orders/:orderNo', element: <OrderDetailPage /> },
        ],
      },
      { element: guard('settings'), children: [{ path: 'settings', element: <SettingsPage /> }] },
      { element: guard('otp'), children: [{ path: 'otp-requests', element: <OtpRequestsPage /> }] },
      {
        element: guard('products'),
        children: [
          { path: 'products', element: <ProductsListPage /> },
          { path: 'products/new', element: <ProductEditPage /> },
          { path: 'products/:id', element: <ProductEditPage /> },
        ],
      },
      { element: guard('stock'), children: [{ path: 'website-stock', element: <WebsiteStockPage /> }] },
      {
        element: guard('content'),
        children: [
          { path: 'content/banners', element: <BannersPage /> },
          { path: 'content/banners/new', element: <BannerEditPage /> },
          { path: 'content/banners/:id', element: <BannerEditPage /> },
          { path: 'content/homepage', element: <HomepagePage /> },
          { path: 'content/homepage/new', element: <SectionEditPage /> },
          { path: 'content/homepage/:id', element: <SectionEditPage /> },
          { path: 'content/pages', element: <PagesListPage /> },
          { path: 'content/pages/new', element: <PageEditPage /> },
          { path: 'content/pages/:id', element: <PageEditPage /> },
          { path: 'content/blog', element: <PostsListPage /> },
          { path: 'content/blog/new', element: <PostEditPage /> },
          { path: 'content/blog/:id', element: <PostEditPage /> },
        ],
      },
      {
        element: guard('developer'),
        children: [
          { path: 'developer', element: <DevOverviewPage /> },
          { path: 'developer/systems', element: <DevSystemsPage /> },
          { path: 'developer/page-speed', element: <DevPageSpeedPage /> },
          { path: 'developer/api', element: <DevApiPage /> },
          { path: 'developer/server', element: <DevServerPage /> },
          { path: 'developer/errors', element: <DevErrorsPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
