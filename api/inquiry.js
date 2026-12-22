// Vercel Function: POST /api/inquiry
// Sends the custom inquiry to info@photografikstudios.com through Resend when RESEND_API_KEY is set.
// Without a key it returns 503 and the browser falls back to a prepared email, so nothing is lost.
// Secrets stay server-side. No inquiry content is logged.

import { cleanVisit } from '../src/lib/guidance-core.js';
import { INQUIRY_LIMITS, inquiryLengthErrors } from '../src/lib/inquiry-core.js';

const TO = process.env.INQUIRY_TO || 'info@photografikstudios.com';
const FROM = process.env.INQUIRY_FROM || 'Photografik Studios Website <website@photografikstudios.com>';
const clean = (v, n = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Review deliberate solicitations while leaving ambiguous briefs in the normal intake.
function requiresReview({ company, deliverables }) {
  const financing = /\b(?:family office|private backing|business capital|financing options)\b/i;
  const outreach = /\b(?:interested in backing|looking for one photographer to partner|would you want to be introduced|who(?:'s| is) the right person to talk to|handpick and introduce)\b/i;
  const vendor = /\b(?:i take on contract work|we offer|i can build you|we can build you|i provide|our agency offers)\b/i;
  const sales = /\b(?:software subscriptions|ai development|custom ai|software development capacity|lead generation services|seo services)\b/i;
  return (financing.test(company + ' ' + deliverables) && outreach.test(deliverables)) ||
    (vendor.test(deliverables) && sales.test(deliverables));
}

async function verifyTurnstile(token) {
  const secret = process.env.INQUIRY_TURNSTILE_SECRET;
  if (!secret && !process.env.INQUIRY_TURNSTILE_SITE_KEY) return 'disabled';
  if (!secret || !process.env.INQUIRY_TURNSTILE_SITE_KEY) return 'unavailable';
  if (typeof token !== 'string' || !token || token.length > 2048) return 'invalid';
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(4500),
      body: JSON.stringify({ secret, response: token }),
    });
    if (!response.ok) return 'unavailable';
    const verification = await response.json();
    const host = process.env.INQUIRY_TURNSTILE_HOST || 'www.photografikstudios.com';
    if (verification['error-codes']?.some(code => ['internal-error', 'invalid-input-secret', 'missing-input-secret'].includes(code))) return 'unavailable';
    return verification.success === true && verification.action === 'inquiry' && verification.hostname === host ? 'verified' : 'invalid';
  } catch {
    return 'unavailable';
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false }); }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  if (body.website) return res.status(202).json({ received: true }); // honeypot: pretend success

  const tooLong = inquiryLengthErrors(body);
  if (tooLong.length) return res.status(400).json({ ok: false, errors: tooLong });

  const data = {
    ...Object.fromEntries(Object.entries(INQUIRY_LIMITS).map(([name, limit]) => [name, clean(body[name], limit)])),
    // Keep the paragraph structure the visitor entered; other fields still strip header/control characters.
    deliverables: String(body.deliverables ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim(),
    ...cleanVisit(body),
  };
  const errors = [];
  if (!data.name) errors.push('name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) errors.push('email');
  if (!data.type) errors.push('type');
  if (errors.length) return res.status(400).json({ ok: false, errors });

  const verification = await verifyTurnstile(body.turnstileToken);
  if (verification === 'invalid' || verification === 'unavailable') {
    return res.status(verification === 'invalid' ? 422 : 503).json({ ok: false, verification });
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) return res.status(503).json({ ok: false, fallback: 'mailto' });

  const review = requiresReview(data);
  const rows = Object.entries(data).filter(([, v]) => v);
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  const html = `<table>${rows.map(([k, v]) => `<tr><th align="left" valign="top" style="padding:4px 12px 4px 0">${escapeHtml(k)}</th><td style="padding:4px 0;white-space:pre-wrap">${escapeHtml(v)}</td></tr>`).join('')}</table>`;

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [TO], reply_to: data.email, subject: `${review ? 'Website inquiry review' : 'Website inquiry'}: ${data.type} from ${data.name}`, text, html }),
    });
    if (!r.ok) { console.error('inquiry: email provider returned', r.status); return res.status(502).json({ ok: false, fallback: 'mailto' }); }
    return review ? res.status(202).json({ received: true }) : res.status(200).json({ ok: true, lead: true });
  } catch {
    console.error('inquiry: email provider unreachable');
    return res.status(502).json({ ok: false, fallback: 'mailto' });
  }
}
