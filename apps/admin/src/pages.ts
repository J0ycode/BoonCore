import { lazyPage } from '@boon/ui'

/** Every page in its own chunk; nav links preload them on hover, focus or touch. */
export const pages = {
  banners: lazyPage(() => import('./pages/content/BannersPage.tsx'), 'BannersPage'),
  bannerEdit: lazyPage(() => import('./pages/content/BannerEditPage.tsx'), 'BannerEditPage'),
  homepage: lazyPage(() => import('./pages/content/HomepagePage.tsx'), 'HomepagePage'),
  sectionEdit: lazyPage(() => import('./pages/content/SectionEditPage.tsx'), 'SectionEditPage'),
  pagesList: lazyPage(() => import('./pages/content/PagesListPage.tsx'), 'PagesListPage'),
  pageEdit: lazyPage(() => import('./pages/content/PageEditPage.tsx'), 'PageEditPage'),
  posts: lazyPage(() => import('./pages/content/PostsListPage.tsx'), 'PostsListPage'),
  postEdit: lazyPage(() => import('./pages/content/PostEditPage.tsx'), 'PostEditPage'),
  otp: lazyPage(() => import('./pages/OtpRequestsPage.tsx'), 'OtpRequestsPage'),
  changePassword: lazyPage(() => import('./pages/account/ChangePasswordPage.tsx'), 'ChangePasswordPage'),
  orderDetail: lazyPage(() => import('./pages/orders/OrderDetailPage.tsx'), 'OrderDetailPage'),
  customers: lazyPage(() => import('./pages/customers/CustomersPage.tsx'), 'CustomersPage'),
  customerDetail: lazyPage(() => import('./pages/customers/CustomerDetailPage.tsx'), 'CustomerDetailPage'),
  coupons: lazyPage(() => import('./pages/coupons/CouponsPage.tsx'), 'CouponsPage'),
  couponEdit: lazyPage(() => import('./pages/coupons/CouponEditPage.tsx'), 'CouponEditPage'),
  orders: lazyPage(() => import('./pages/orders/OrdersListPage.tsx'), 'OrdersListPage'),
  refunds: lazyPage(() => import('./pages/orders/RefundsPage.tsx'), 'RefundsPage'),
  backInStock: lazyPage(() => import('./pages/orders/BackInStockPage.tsx'), 'BackInStockPage'),
  settings: lazyPage(() => import('./pages/settings/SettingsPage.tsx'), 'SettingsPage'),
  productEdit: lazyPage(() => import('./pages/products/ProductEditPage.tsx'), 'ProductEditPage'),
  products: lazyPage(() => import('./pages/products/ProductsListPage.tsx'), 'ProductsListPage'),
  devOverview: lazyPage(() => import('@boon/dev-dashboard'), 'DevOverviewPage'),
  devSystems: lazyPage(() => import('@boon/dev-dashboard'), 'DevSystemsPage'),
  devPageSpeed: lazyPage(() => import('@boon/dev-dashboard'), 'DevPageSpeedPage'),
  devApi: lazyPage(() => import('@boon/dev-dashboard'), 'DevApiPage'),
  devServer: lazyPage(() => import('@boon/dev-dashboard'), 'DevServerPage'),
  devErrors: lazyPage(() => import('@boon/dev-dashboard'), 'DevErrorsPage'),
}

/** Nav path to the chunk it opens. */
export const preloads: Record<string, () => unknown> = {
  '/orders': pages.orders.preload,
  '/refunds': pages.refunds.preload,
  '/back-in-stock': pages.backInStock.preload,
  '/customers': pages.customers.preload,
  '/coupons': pages.coupons.preload,
  '/products': pages.products.preload,
  '/otp-requests': pages.otp.preload,
  '/settings': pages.settings.preload,
  '/content/banners': pages.banners.preload,
  '/content/homepage': pages.homepage.preload,
  '/content/pages': pages.pagesList.preload,
  '/content/blog': pages.posts.preload,
  '/developer': pages.devOverview.preload,
}
