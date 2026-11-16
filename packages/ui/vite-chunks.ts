/**
 * Vendor chunks for the staff apps: React, the router and TanStack Query change far less often than app code,
 * so after a deploy browsers keep these files and only download the app chunks that changed.
 * Use as build.rolldownOptions.output.codeSplitting in each app's vite.config.ts.
 */
export const vendorChunks = {
  groups: [
    { name: 'react', test: /[\/]node_modules[\/](react|react-dom|scheduler)[\/]/, priority: 30 },
    { name: 'router', test: /[\/]node_modules[\/](react-router|cookie|set-cookie-parser)[\/]/, priority: 20 },
    { name: 'tanstack', test: /[\/]node_modules[\/]@tanstack[\/]/, priority: 10 },
  ],
}
