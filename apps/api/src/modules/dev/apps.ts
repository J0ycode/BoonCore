import type { IncomingHttpHeaders } from "node:http";

/** The five front-end systems. Perf rows from anything else (direct API use, scripts, crawlers) are tagged "other". */
export const APPS = ["shop", "admin", "store", "pos", "ops"] as const;
export type App = (typeof APPS)[number];
export type AppTag = App | "other";
export const APP_TAGS = [...APPS, "other"] as const;

const DOMAIN_ENV: Record<App, string> = {
  shop: "SHOP_DOMAIN",
  admin: "ADMIN_DOMAIN",
  store: "STORE_DOMAIN",
  pos: "POS_DOMAIN",
  ops: "OPS_DOMAIN",
};

/** Local Vite dev servers (see each app's vite.config.ts); their proxies keep the browser's Host header. */
const DEV_PORTS: Record<string, App> = { "5173": "shop", "5174": "admin", "5175": "store", "5176": "pos", "5177": "ops" };

type Env = Record<string, string | undefined>;

/** "Host" header or URL to { hostname, port }, lower-cased; null when it cannot be parsed. */
function parseHost(value: string | undefined, isUrl: boolean) {
  if (!value) return null;
  try {
    const url = new URL(isUrl ? value : `http://${value}`);
    return { hostname: url.hostname.toLowerCase(), port: url.port };
  } catch {
    return null;
  }
}

function appForHost(host: { hostname: string; port: string } | null, env: Env): App | null {
  if (!host) return null;
  for (const app of APPS) {
    const domain = env[DOMAIN_ENV[app]]?.trim().toLowerCase();
    if (!domain) continue;
    if (host.hostname === domain || (app === "shop" && host.hostname === `www.${domain}`)) return app;
  }
  if (host.hostname === "localhost" || host.hostname === "127.0.0.1") return DEV_PORTS[host.port] ?? null;
  return null;
}

/** The test site serves every app from one host, each under "/<app>/" (deploy/STAGING.md), so the page path names it. */
function appForStagingPath(referer: string | undefined): App | null {
  if (!referer) return null;
  try {
    const first = new URL(referer).pathname.split("/")[1];
    return APPS.find((app) => app === first) ?? null;
  } catch {
    return null;
  }
}

/**
 * The calling system. Caddy serves /api/* on every app's own domain and passes the Host header through, so Host is
 * the primary signal; Origin and then Referer cover calls made to the API domain from an app page. Anything else is
 * "other". Headers are client-controlled, so this is a reporting label only, never an access decision.
 */
export function detectApp(headers: IncomingHttpHeaders, env: Env = process.env): AppTag {
  const referer = typeof headers.referer === "string" ? headers.referer : undefined;
  return (
    (env.STAGING === "1" ? appForStagingPath(referer) : null) ??
    appForHost(parseHost(headers.host, false), env) ??
    appForHost(parseHost(headers.origin, true), env) ??
    appForHost(parseHost(referer, true), env) ??
    "other"
  );
}
