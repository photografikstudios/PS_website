// Small HTML helpers used by the page templates.
import { focalPosition } from './focal.js';
export { focalPosition } from './focal.js';

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const attrs = (o) => Object.entries(o)
  .filter(([, v]) => v !== false && v != null)
  .map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(' ');

export const join = (arr, fn) => arr.map(fn).join('');

// Focal point chosen in /admin for a cropped photo: which part stays in frame when a card crops it.
export const focalAttr = (f) => (focalPosition(f) ? ` style="object-position: ${focalPosition(f)}"` : '');

// Portrait phones: hero films are cropped by object-fit: cover to well under 640 of their 1280 px width (hero aspect
// stays below 0.89 when the viewport is narrower than 3:5, even with 78svh heroes and browser toolbars showing).
export const HERO_STILL_MEDIA = '(max-width: 700px) and (max-aspect-ratio: 3/5)';
export const heroPhoneStill = (id) => `/images/hero/${esc(id)}-phone.webp`;

export function createContext({ site, reviewMode, onVercel, heroStills = {}, imageInfo = () => null }) {
  const isLocal = (p) => typeof p === 'string' && (p.startsWith('/v/') || p.startsWith('/images/library/'));
  const mediaUrl = (p) => (!p ? '' : /^https?:/.test(p) || isLocal(p) ? p : site.media.base + p);

  // Resize both library and other photographs for the actual display. Originals stay available to viewers.
  // A local build uses committed originals; Vercel negotiates AVIF/WebP and caches the resized responses.
  const WIDTHS = [320, 480, 640, 768, 1080, 1600, 2200];
  const resizeWidths = (p, widths = WIDTHS) => widths.filter(w => w <= (imageInfo(p)?.width || Infinity));
  const optimized = (p, w, q = 75) => {
    const u = mediaUrl(p);
    if (!onVercel) return u;
    const widths = resizeWidths(p);
    if (!widths.length) return u;
    return `/_vercel/image?url=${encodeURIComponent(u)}&w=${Math.min(w, widths.at(-1))}&q=${q}`;
  };
  const srcset = (p, widths = WIDTHS) => (onVercel ? resizeWidths(p, widths).map((w) => `${optimized(p, w)} ${w}w`).join(', ') || null : null);

  const imageDimensions = (p) => { const d = imageInfo(p); return d ? attrs({ width: d.width, height: d.height }) : ''; };

  function img(p, { alt = '', sizes = '100vw', cls = '', eager = false, widths, width, height, thumb, focal, fallback } = {}) {
    // Build-encoded stills ship a smaller copy; use actual widths, including portrait photos.
    const local = !onVercel && isLocal(p) && thumb;
    const size = imageInfo(p);
    width ??= size?.width; height ??= size?.height;
    return `<img ${attrs({
      src: local ? thumb : optimized(p, 1080), srcset: local ? `${thumb} ${imageInfo(thumb)?.width || 900}w, ${p} ${size?.width || 2000}w` : srcset(p, widths), sizes: local || onVercel ? sizes : null, alt,
      'data-fallback-src': fallback || (onVercel ? mediaUrl(p) : null),
      class: cls || null, loading: eager ? 'eager' : 'lazy', decoding: 'async',
      fetchpriority: eager ? 'high' : null, width, height, style: focalPosition(focal) ? `object-position: ${focalPosition(focal)}` : null,
    })}>`;
  }

  const needsApproval = (rec, note) => {
    if (!reviewMode) return '';
    if (rec && rec.approval === 'approved') return '';
    const title = note || rec?.note || '';
    return `<span class="needs-approval" ${title ? `title="${esc(title)}"` : ''}>Needs approval</span>`;
  };

  /** Inline video player: poster + start button, then native controls inside the frame. No dialog. */
  function videoPlayer(m, { sizes = '(min-width: 900px) 30vw, 90vw', eagerPoster = false } = {}) {
    const posterSrc = m.poster ? optimized(m.poster, 768) : null;
    const durationLabel = m.duration ? `${Math.floor(m.duration / 60)}:${String(m.duration % 60).padStart(2, '0')}` : '';
    const label = `Play ${m.title}${durationLabel ? `, ${durationLabel} (${m.duration} seconds)` : ''}`;
    const src = mediaUrl(m.src) + (m.poster ? '' : `#t=${m.posterTime ?? 0.5}`);
    return `<div class="vplayer vplayer--${esc(m.orientation)}" data-video data-id="${esc(m.id)}" data-title="${esc(m.title)}">
  <video ${attrs({ src, poster: eagerPoster ? posterSrc : null, 'data-video-poster': !eagerPoster ? posterSrc : null, playsinline: true, preload: 'none', 'aria-label': m.title, 'webkit-playsinline': true })}>
    ${m.captions && m.captions !== 'burned-in' ? `<track kind="captions" srclang="en" label="English" src="${esc(mediaUrl(m.captions))}"${m.openCaptions ? '' : ' default'}>` : ''}
  </video>
  ${!m.poster ? `<div class="vplayer__frame" aria-hidden="true"></div>` : ''}
  <button type="button" class="vplayer__start" aria-label="${esc(label)}">
    <span class="vplayer__icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg></span>
    ${m.duration ? `<span class="vplayer__dur">${Math.floor(m.duration / 60)}:${String(m.duration % 60).padStart(2, '0')}</span>` : ''}
  </button>
</div>`;
  }

  /** Muted, looping video (hero, tiles, in-page examples). Poster shows when motion is reduced or before load.
   *  Every loop starts preload="none"; site.js starts it on screen (phone heroes wait for the visitor to press Play).
   *  Only the hero (eager) carries its poster up front; other posters load as they near the viewport.
   *  Decorative by default (aria-hidden); pass a label when the loop is an example the visitor should know about. */
  function ambient(id, { cls = '', eager = false, label = '' } = {}) {
    const poster = imageInfo(`/images/hero/${id}-poster.webp`) ? `/images/hero/${esc(id)}-poster.webp` : `/v/${esc(id)}.webp`;
    // Hero (eager): the still is a <picture> under the video instead of a poster attribute, so portrait phones load a
    // 640x720 centre crop (what object-fit: cover shows there anyway) rather than the full 1280x720 frame.
    // Prefer that optimized crop; a recent imported film can use its existing checked poster until a crop exists.
    const still = eager ? `<picture class="hero-still"><source media="${HERO_STILL_MEDIA}" srcset="${esc(heroStills[id] || heroPhoneStill(id))}" width="640" height="720"><img src="${poster}" alt="" width="1280" height="720" fetchpriority="high"></picture>` : '';
    const film = `<video class="ambient ${cls}" data-ambient muted loop playsinline preload="none" ${eager ? `data-still="${poster}"` : `data-poster="${poster}"`} ${label ? `aria-label="${esc(label)}"` : 'aria-hidden="true"'} tabindex="-1" disableremoteplayback>
    <source src="/v/${esc(id)}-loop.mp4" type="video/mp4"></video>`;
    return `${still}${eager ? `<script type="application/json" data-ambient-template>${JSON.stringify(film).replace(/</g, '\\u003c')}</script>` : film}`;
  }

  return { mediaUrl, optimized, imageInfo, imageDimensions, img, needsApproval, videoPlayer, ambient, isLocal };
}
