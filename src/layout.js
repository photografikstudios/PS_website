import { esc, attrs, join } from './lib/html.js';
import { guidanceView } from './lib/guidance-view.js';

// Keep the three vendors behind the same gate, before queuing a page view or requesting a script.
function allowAnalytics(canonicalHost) {
  if (location.hostname !== canonicalHost || navigator.webdriver) return false;
  const query = new URLSearchParams(location.search);
  const mode = query.get('analytics_test');
  const test = mode === '1' || query.get('ga_debug') === '1';
  try {
    if (test) localStorage.setItem('pgk_analytics_test', '1');
    else if (mode === '0') localStorage.removeItem('pgk_analytics_test');
    if (localStorage.getItem('pgk_analytics_test') === '1') return false;
  } catch {
    // An explicit test request remains excluded even if browser storage is unavailable.
  }
  return !test && !/^\/(?:_performance|admin|dashboard|review|404)(?:[/.]|$)/i.test(location.pathname);
}

function analyticsGate(site, reviewMode) {
  if (reviewMode) return '';
  const host = JSON.stringify(new URL(site.canonicalOrigin).hostname);
  return `<script>window.pgkAnalyticsEnabled=(${allowAnalytics.toString()})(${host});</script>`;
}

function vercelAnalyticsTag(reviewMode) {
  if (reviewMode) return '';
  return `<script>(function(){
  if (!window.pgkAnalyticsEnabled) return;
  window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};
  window.si=window.si||function(){(window.siq=window.siq||[]).push(arguments)};
  for (const src of ['/_vercel/insights/script.js','/_vercel/speed-insights/script.js']) {
    const script=document.createElement('script');
    script.src=src;
    document.head.appendChild(script);
  }
})();</script>`;
}
export const GA4_ID = /^G-[A-Z0-9]{4,16}$/;
export function ga4Tag(site, reviewMode) {
  const id = site.analytics?.ga4MeasurementId || '';
  if (!id || reviewMode) return '';
  if (!GA4_ID.test(id)) throw new Error(`content/site.json analytics.ga4MeasurementId "${id}" is not a GA4 Measurement ID (G-XXXXXXXXXX)`);
  // Queue the landing immediately, but let the hero still and fonts paint before the tag executes.
  return `<script>(function(){
if (!window.pgkAnalyticsEnabled) return;
const preload=document.createElement('link');
preload.rel='preload';preload.as='script';preload.fetchPriority='low';preload.href='https://www.googletagmanager.com/gtag/js?id=${id}';
document.head.appendChild(preload);
window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag('js',new Date());gtag('config','${id}');
(function(){let loaded=false;let watchdog;window.pgkStartAnalytics=function start(){if(loaded)return;loaded=true;clearTimeout(watchdog);const s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${id}';s.onload=function(){window.pgkAnalyticsLoaded=true};document.head.appendChild(s)};const start=window.pgkStartAnalytics;function painted(){const frames=()=>requestAnimationFrame(()=>requestAnimationFrame(start));if(typeof performance!=='undefined'&&performance.getEntriesByType('paint').some(e=>e.name==='first-contentful-paint'))frames();else if(window.PerformanceObserver&&PerformanceObserver.supportedEntryTypes?.includes('paint')){const o=new PerformanceObserver(list=>{if(list.getEntries().some(e=>e.name==='first-contentful-paint')){o.disconnect();frames()}});o.observe({type:'paint',buffered:true})}else frames()}function ready(){const im=document.querySelector('.hero-still img');Promise.all([document.fonts?document.fonts.ready:Promise.resolve(),im&&im.decode?im.decode().catch(()=>{}):Promise.resolve()]).then(painted,start)}watchdog=setTimeout(start,4000);if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready,{once:true});else ready();addEventListener('pointerdown',start,{once:true,capture:true});addEventListener('keydown',start,{once:true,capture:true});addEventListener('pagehide',start,{once:true});})();})();</script>`;
}

export function layout(ctx, { route, body, seo, jsonLd, scripts = [], dark = false, overlay = false, ogType = 'website', articleDates = null }) {
  const { site, reviewMode, img, mediaUrl } = ctx;
  const canonical = site.canonicalOrigin + (route === '/' ? '/' : route);
  const booking = site.destinations.booking.href;
  const isActive = (href) => (href === '/' ? route === '/' : route === href || route.startsWith(href + '/'));

  const navItems = join(site.nav, (n) => `<li class="nav__item">
      <a class="nav__link" href="${n.href}" ${isActive(n.href) ? 'aria-current="page"' : ''}>${esc(n.label)}</a>
      ${n.children ? `<ul class="nav__sub">${join(n.children.filter((c) => c.href !== n.href), (c) => `<li><a href="${c.href}" ${route === c.href ? 'aria-current="page"' : ''}>${esc(c.label)}</a></li>`)}</ul>` : ''}
    </li>`);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<script>document.documentElement.classList.add('js')</script>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(seo.title)}</title>
<meta name="description" content="${esc(seo.description)}">
<link rel="canonical" href="${esc(canonical)}">
${reviewMode ? '<meta name="robots" content="noindex, nofollow">' : route === '/404' ? '<meta name="robots" content="noindex, follow">' : ''}
<meta property="og:type" content="${esc(ogType)}">
${articleDates?.published ? `<meta property="article:published_time" content="${esc(articleDates.published)}">` : ''}${articleDates?.modified ? `\n<meta property="article:modified_time" content="${esc(articleDates.modified)}">` : ''}
<meta property="og:site_name" content="Photografik Studios">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${esc(seo.title)}">
<meta property="og:description" content="${esc(seo.description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc((() => { const u = mediaUrl(seo.image || site.media.hero); return u.startsWith('/') ? site.canonicalOrigin + u : u; })())}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#212623">
<link rel="icon" href="/images/photografik-2027/brand/photografik-logo-192.webp">
${(() => { const m = body.match(/<picture class="hero-still"><source media="([^"]+)" srcset="([^"]+)"[^>]*><img src="([^"]+)"/); return m ? `<link rel="preload" as="image" href="${m[2]}" media="${m[1]}" fetchpriority="high">\n<link rel="preload" as="image" href="${m[3]}" media="not all and ${m[1]}" fetchpriority="high">` : ''; })()}
<link rel="preload" href="/assets/fonts/instrument-serif-400-latin-60c06664.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/dm-sans-latin-aa530716.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/styles.css?v=${ctx.version}">
${analyticsGate(site, reviewMode)}
${ga4Tag(site, reviewMode)}
${join([].concat(jsonLd || []), (j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`)}
</head>
<body class="${[dark ? 'page--dark' : '', overlay ? 'has-overlay' : ''].join(' ').trim()}">
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap site-header__inner">
    <a class="brand" href="/" aria-label="Photografik Studios, home">
      <img src="/images/photografik-2027/brand/photografik-logo-96.webp" srcset="/images/photografik-2027/brand/photografik-logo-96.webp 96w, /images/photografik-2027/brand/photografik-logo-192.webp 192w" sizes="40px" alt="" class="brand__logo" decoding="async" width="40" height="40">
      <span class="brand__name">Photografik <span>Studios</span></span>
    </a>
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav"><span class="menu-toggle__bars" aria-hidden="true"></span><span class="menu-toggle__label">Menu</span></button>
    <nav id="site-nav" class="nav" aria-label="Main">
      <ul class="nav__list">${navItems}</ul>
      <a class="btn btn--small nav__cta" href="${booking}" data-track="book_click" data-track-location="header">Book a Shoot</a>
    </nav>
  </div>
</header>
<main id="main" tabindex="-1">
${body}
</main>
<footer class="site-footer">
  <div class="wrap site-footer__grid">
    <div>
      <p class="site-footer__brand">Photografik<br><em>Studios</em></p>
      <p class="muted">${esc(site.serviceArea)}</p>
      <p><a href="mailto:${site.email}">${site.email}</a><br><a href="${site.phoneHref}">${site.phone}</a></p>
    </div>
    <nav aria-label="Footer">
      <ul class="site-footer__links">${join(site.footerNav, (l) => `<li><a href="${l.href}">${esc(l.label)}</a></li>`)}</ul>
    </nav>
    <div>
      <p class="eyebrow">Ready to book?</p>
      <p><a class="btn btn--rust" href="${booking}" data-track="book_click" data-track-location="footer">Book a Shoot</a></p>
      <p><a class="link-arrow" href="/contact">Send a Project Brief</a></p>
      <ul class="site-footer__social">${join(site.social, (s) => `<li><a href="${s.href}" rel="noopener">${esc(s.label)}</a></li>`)}</ul>
    </div>
  </div>
  <div class="wrap site-footer__base"><p>© ${new Date().getFullYear()} Photografik Studios Inc.</p>${ctx.legal && (ctx.legal.ready || reviewMode) ? `<p class="site-footer__legal">${esc(ctx.legal.acceptance.text).replace('Terms &amp; Conditions', '<a href="/terms">Terms &amp; Conditions</a>').replace('Licensing &amp; Usage Rights Policy', '<a href="/licensing">Licensing &amp; Usage Rights Policy</a>')}</p>` : ''}</div>
</footer>
${guidanceView(ctx, route)}
<script type="module" src="/assets/site.js?v=${ctx.version}"></script>
<script type="module" src="/assets/guidance.js?v=${ctx.version}"></script>
${join(scripts, (s) => `<script type="module" src="/assets/${s}?v=${ctx.version}"></script>`)}
${vercelAnalyticsTag(reviewMode)}
</body>
</html>`;
}
