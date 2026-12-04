import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { HomePage } from './pages/HomePage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'

// Every page except home loads on demand, so the first visit only downloads the layout and the home page.
const AccountPage = lazy(() => import('./pages/AccountPage.tsx').then((m) => ({ default: m.AccountPage })))
const BlogListPage = lazy(() => import('./pages/BlogListPage.tsx').then((m) => ({ default: m.BlogListPage })))
const BlogPostPage = lazy(() => import('./pages/BlogPostPage.tsx').then((m) => ({ default: m.BlogPostPage })))
const CartPage = lazy(() => import('./pages/CartPage.tsx').then((m) => ({ default: m.CartPage })))
const CheckoutPage = lazy(() => import('./pages/CheckoutPage.tsx').then((m) => ({ default: m.CheckoutPage })))
const CheckoutReturnPage = lazy(() => import('./pages/CheckoutReturnPage.tsx').then((m) => ({ default: m.CheckoutReturnPage })))
const CmsPageView = lazy(() => import('./pages/CmsPageView.tsx').then((m) => ({ default: m.CmsPageView })))
const ListingPage = lazy(() => import('./pages/ListingPage.tsx').then((m) => ({ default: m.ListingPage })))
const OrderPage = lazy(() => import('./pages/OrderPage.tsx').then((m) => ({ default: m.OrderPage })))
const ProductPage = lazy(() => import('./pages/ProductPage.tsx').then((m) => ({ default: m.ProductPage })))
const StoresPage = lazy(() => import('./pages/StoresPage.tsx').then((m) => ({ default: m.StoresPage })))
const StorePage = lazy(() => import('./pages/StorePage.tsx').then((m) => ({ default: m.StorePage })))
const TrackPage = lazy(() => import('./pages/TrackPage.tsx').then((m) => ({ default: m.TrackPage })))
const WishlistPage = lazy(() => import('./pages/WishlistPage.tsx').then((m) => ({ default: m.WishlistPage })))

const page = (element: ReactNode) => (
  <Suspense
    fallback={
      <div role="status" aria-label="Loading" className="container-page min-h-[60vh] animate-pulse py-12">
        <div className="h-9 w-1/2 rounded-lg bg-mist" />
      </div>
    }
  >
    {element}
  </Suspense>
)

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'c/:slug', element: page(<ListingPage key="category" mode="category" />) },
      { path: 'collections/:slug', element: page(<ListingPage key="collection" mode="collection" />) },
      { path: 'search', element: page(<ListingPage key="search" mode="search" />) },
      { path: 'p/:slug', element: page(<ProductPage />) },
      { path: 'cart', element: page(<CartPage />) },
      { path: 'wishlist', element: page(<WishlistPage />) },
      { path: 'checkout', element: page(<CheckoutPage />) },
      { path: 'checkout/return', element: page(<CheckoutReturnPage />) },
      { path: 'account', element: page(<AccountPage />) },
      { path: 'account/orders/:orderNo', element: page(<OrderPage />) },
      { path: 'track', element: page(<TrackPage />) },
      { path: 'track-order', element: page(<TrackPage />) },
      { path: 'pages/:slug', element: page(<CmsPageView />) },
      { path: 'blog', element: page(<BlogListPage />) },
      { path: 'blog/:slug', element: page(<BlogPostPage />) },
      { path: 'stores', element: page(<StoresPage />) },
      { path: 'stores/:slug', element: page(<StorePage />) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
],
  // "/" on the live hosts; "/<app>/" on the one-host test site (VITE_STAGING=1, see vite.config.ts).
  { basename: import.meta.env.BASE_URL },
)
