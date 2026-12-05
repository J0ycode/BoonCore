import { createBrowserRouter, Navigate } from 'react-router'
import { HomeRoute } from './components/HomeRoute.tsx'
import { Layout } from './components/Layout.tsx'
import { RequireAccess } from './components/NoAccess.tsx'
import { canUse, type Area } from './lib/access.ts'
import { pages as P } from './pages.ts'
import { LoginPage } from './pages/LoginPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'

const guard = (area: Area) => <RequireAccess allowed={(user) => canUse(user, area)} />

export const router = createBrowserRouter([
  { path: 'login', element: <LoginPage /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <HomeRoute /> },
      { path: 'account/password', element: <P.changePassword /> },
      {
        element: guard('orders'),
        children: [
          { path: 'orders', element: <P.orders /> },
          { path: 'orders/:orderNo', element: <P.orderDetail /> },
          { path: 'refunds', element: <P.refunds /> },
          { path: 'back-in-stock', element: <P.backInStock /> },
          { path: 'customers', element: <P.customers /> },
          { path: 'customers/:id', element: <P.customerDetail /> },
          { path: 'coupons', element: <P.coupons /> },
          { path: 'coupons/new', element: <P.couponEdit /> },
          { path: 'coupons/:id', element: <P.couponEdit /> },
        ],
      },
      {
        element: guard('marketing'),
        children: [
          { path: 'marketing', element: <P.marketing /> },
          { path: 'marketing/ideas', element: <P.marketingIdeas /> },
          { path: 'marketing/campaigns/new', element: <P.marketingCampaignEdit /> },
          { path: 'marketing/campaigns/:id', element: <P.marketingCampaign /> },
          { path: 'marketing/campaigns/:id/edit', element: <P.marketingCampaignEdit /> },
          { path: 'marketing/items/new', element: <P.marketingItemEdit /> },
          { path: 'marketing/items/:id', element: <P.marketingItemEdit /> },
        ],
      },
      { element: guard('settings'), children: [{ path: 'settings', element: <P.settings /> }, { path: 'whatsapp', element: <P.whatsapp /> }] },
      { element: guard('otp'), children: [{ path: 'otp-requests', element: <P.otp /> }] },
      {
        element: guard('products'),
        children: [
          { path: 'products', element: <P.products /> },
          { path: 'products/:id', element: <P.productEdit /> },
          { path: 'website-categories', element: <P.webCategories /> },
        ],
      },
      // Website stock now lives in the Products page; old links and bookmarks land on its Live tab.
      { path: 'website-stock', element: <Navigate to="/products?tab=live" replace /> },
      {
        element: guard('content'),
        children: [
          { path: 'content/banners', element: <P.banners /> },
          { path: 'content/banners/new', element: <P.bannerEdit /> },
          { path: 'content/banners/:id', element: <P.bannerEdit /> },
          { path: 'content/homepage', element: <P.homepage /> },
          { path: 'content/homepage/new', element: <P.sectionEdit /> },
          { path: 'content/homepage/:id', element: <P.sectionEdit /> },
          { path: 'content/pages', element: <P.pagesList /> },
          { path: 'content/pages/new', element: <P.pageEdit /> },
          { path: 'content/pages/:id', element: <P.pageEdit /> },
          { path: 'content/blog', element: <P.posts /> },
          { path: 'content/blog/new', element: <P.postEdit /> },
          { path: 'content/blog/:id', element: <P.postEdit /> },
        ],
      },
      {
        element: guard('developer'),
        children: [
          { path: 'developer', element: <P.devOverview /> },
          { path: 'developer/systems', element: <P.devSystems /> },
          { path: 'developer/page-speed', element: <P.devPageSpeed /> },
          { path: 'developer/api', element: <P.devApi /> },
          { path: 'developer/server', element: <P.devServer /> },
          { path: 'developer/errors', element: <P.devErrors /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
],
  // "/" on the live hosts; "/<app>/" on the one-host test site (VITE_STAGING=1, see vite.config.ts).
  { basename: import.meta.env.BASE_URL },
)
