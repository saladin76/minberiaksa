import { checkSiteAccess } from './lib/site-security/request';
import type { NextFetchEvent } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import {
  ALLOWED_URL_CURRENCIES,
  normalizeCurrencyParamToCookie,
} from './lib/currency-link';
import { currencyForCountry } from './lib/geo/country-to-currency';
import { localeForCountry } from './lib/geo/country-to-locale';
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from './lib/locales';
import { redirectLegacyPath } from './lib/minbar/slug-routing';
import { FBC_SHADOW_COOKIE, FBC_SHADOW_MAX_AGE_SECONDS, fbcShadowToSet, trackingRefused } from './lib/attribution/server-click-cookie';

// Single source of truth (enabled/public locales)  see `lib/locales.ts`.
const LOCALES = SUPPORTED_LOCALES;
const LOCALE_IN_PATH_RE = new RegExp(`^/(${SUPPORTED_LOCALES.join('|')})(/|$)`);

const intl = createIntlMiddleware({
  locales: LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: 'always',
  // No hreflang `Link` response header. It lists the URL in every locale, and
  // with a long Arabic project slug (percent-encoded, ×19 locales) the headers
  // outgrew nginx's 4 KB proxy buffer: nginx answered 502 for exactly those
  // projects. Every page already carries the same alternates as
  // <link rel="alternate" hreflang> tags in its HTML (generateMetadata).
  alternateLinks: false,
});

const CURRENCY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

/** ISO country code from edge-injected headers (Vercel / Cloudflare). */
function countryFromHeaders(req: NextRequest): string | null {
  const vercel = req.headers.get('x-vercel-ip-country')?.trim().toUpperCase();
  if (vercel && /^[A-Z]{2}$/.test(vercel) && vercel !== 'XX') return vercel;
  const cf = req.headers.get('cf-ipcountry')?.trim().toUpperCase();
  if (cf && /^[A-Z]{2}$/.test(cf) && cf !== 'XX') return cf;
  return null;
}

// Next 16 `proxy` (the former `middleware`). It runs on the Node.js runtime, not the
// Edge runtime  the Edge deployment on Vercel failed at invocation with
// MIDDLEWARE_INVOCATION_FAILED while the same code passes under `next start`.
//
// Runs before SSR so the page renders with `currency` already in cookies 
// otherwise scripts/pixels would fire with the default (USD) before the
// client-side `?currency=` sync catches up.
function localizedResponse(req: NextRequest) {
  const pathname = req.nextUrl.pathname;

  // The app defines no Server Actions, so a `Next-Action` header is always a
  // scanner probing for RSC exploits. Answered here, it no longer reaches Next,
  // which logged every probe as "The Server Reference ID did not match the
  // expected format". Remove this if a Server Action is ever added.
  if (req.headers.has('next-action')) {
    return new NextResponse(null, { status: 400 });
  }

  // Locale-less URL (e.g. a share link generated with auto-locale): pick a
  // locale from the visitor's country and redirect. URLs that already include
  // a locale prefix are left alone so explicit choices are never overridden.
  if (!LOCALE_IN_PATH_RE.test(pathname)) {
    const country = countryFromHeaders(req);
    const locale = localeForCountry(country) ?? DEFAULT_LOCALE;
    const url = req.nextUrl.clone();
    url.pathname = pathname === '/' ? `/${locale}` : `/${locale}${pathname}`;
    // The redirect target re-enters this middleware and picks up the currency
    // cookie there, so we don't need to set it on the 307 response.
    return NextResponse.redirect(url);
  }

  // Every page has one slug in every locale. The Arabic spellings the site
  // used to have are still indexed and shared, so a request for one  under
  // any locale prefix  is 301'd to the canonical URL (`lib/minbar/slug-routing`).
  const legacy = redirectLegacyPath(pathname);
  if (legacy) {
    const url = req.nextUrl.clone();
    url.pathname = legacy;
    return NextResponse.redirect(url, 301);
  }

  // The 404 boundary renders outside the `[locale]` segment, so it has no
  // route params and next-intl's server APIs are unavailable there. Writing
  // the locale onto the request cookies  the same trick this file already
  // uses for currency  lets it read the locale on the very first request,
  // before next-intl's own response cookie has reached the browser.
  const localeInPath = pathname.match(LOCALE_IN_PATH_RE)?.[1];
  if (localeInPath) req.cookies.set('NEXT_LOCALE', localeInPath);

  const currencyParam = req.nextUrl.searchParams.get('currency');
  let normalized: string | null = null;
  if (currencyParam) {
    const upper = currencyParam.toUpperCase();
    if (ALLOWED_URL_CURRENCIES.has(upper)) {
      normalized = normalizeCurrencyParamToCookie(upper);
      // Update the request cookies so anything that reads cookies() during SSR
      // (e.g. server-side currency helpers) sees the new value immediately.
      req.cookies.set('currency', normalized);
    }
  }

  // A cookie left over from a currency that has since been dropped (e.g. MAD)
  // falls back to USD instead of pricing the site in a code we no longer offer.
  const savedCurrency = req.cookies.get('currency')?.value;
  if (!normalized && savedCurrency && !ALLOWED_URL_CURRENCIES.has(savedCurrency.toUpperCase())) {
    normalized = 'USD';
    req.cookies.set('currency', normalized);
  }

  // First-visit geo detection: when there's no `?currency=` and no existing
  // cookie, pick a currency based on the visitor's country from edge headers.
  // Never overrides an explicit choice (cookie already set or URL param given).
  if (!normalized && !req.cookies.get('currency')) {
    const country = countryFromHeaders(req);
    const geoCurrency = currencyForCountry(country);
    if (geoCurrency) {
      normalized = geoCurrency;
      req.cookies.set('currency', normalized);
    }
  }

  const response = intl(req) ?? NextResponse.next();

  // RADORE_INTERNAL_LOCALE_REWRITE
  // next-intl can rewrite an already-localized URL to itself. Continue locally
  // in that case, retaining its locale request headers and cookies. Other
  // internal rewrites must keep the origin Next received behind the VPS proxy.
  const rewrite = response.headers.get('x-middleware-rewrite');
  if (rewrite) {
    const current = new URL(req.url);
    const target = new URL(rewrite, current);
    if (
      target.pathname === current.pathname &&
      target.search === current.search
    ) {
      response.headers.delete('x-middleware-rewrite');
      response.headers.set('x-middleware-next', '1');
    } else {
      target.protocol = current.protocol;
      target.host = current.host;
      response.headers.set('x-middleware-rewrite', target.toString());
    }
  }

  if (normalized) {
    response.cookies.set('currency', normalized, {
      maxAge: CURRENCY_COOKIE_MAX_AGE,
      path: '/',
      sameSite: 'lax',
    });
  }

  // The ad click id, kept where no script can expire it (lib/attribution/server-click-cookie.ts).
  const click = fbcShadowToSet(req.nextUrl.searchParams.get('fbclid'), req.cookies.get(FBC_SHADOW_COOKIE)?.value, trackingRefused(req.headers));
  if (click) {
    response.cookies.set(FBC_SHADOW_COOKIE, click, {
      maxAge: FBC_SHADOW_MAX_AGE_SECONDS,
      path: '/',
      sameSite: 'lax',
      httpOnly: true,
      secure: true,
    });
  }

  return response;
}

export default async function proxy(req: NextRequest, event: NextFetchEvent) {
  if (req.headers.has('next-action')) return new NextResponse(null, { status: 400 });
  const denied = await checkSiteAccess(req, event);
  if (denied) return denied;
  if (/^\/(?:api|dashboard|auth)(?:\/|$)/.test(req.nextUrl.pathname)) return NextResponse.next();
  return localizedResponse(req);
}

export const config = {
  // Include application APIs for access policy enforcement. Static assets and
  // Next internals do not need per-request access checks.
  matcher: ['/((?!_next|_vercel|.*\\..*).*)'],
};
