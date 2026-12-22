// Custom inquiry form: validation, server submit, and an email fallback so no inquiry is lost.
// Shared analytics helper from site.js (not re-imported: a second module instance would double-bind the menu and players).
import { INQUIRY_LIMITS, inquiryLengthError } from './inquiry-core.js';
import { cleanVisit } from './guidance-core.js';
const track = (name, props) => window.pgkTrack?.(name, props);

const form = document.getElementById('inquiry');
const errBox = document.getElementById('form-error');
const EMAIL = 'info@photografikstudios.com';
const typeSel = form.querySelector('#i-type');

const qType = new URLSearchParams(location.search).get('type');
if (qType && [...typeSel.options].some((o) => o.value === qType)) typeSel.value = qType;

const rules = {
  name: (v) => (v.trim() ? '' : 'Please enter your name.'),
  email: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? '' : 'Please enter a valid email address, like name@company.com.'),
  type: (v) => (v ? '' : 'Please choose a project type.'),
};
for (const name of Object.keys(INQUIRY_LIMITS)) {
  if (!form.elements[name]?.addEventListener) continue; // A radio group has no single focus target; its fixed values are checked server-side.
  const required = rules[name];
  rules[name] = value => (required ? required(value) : '') || inquiryLengthError(name, value);
}

const details = form.elements.deliverables;
const detailsCount = document.getElementById('i-deliverables-count');
function updateDetailsCount() {
  if (detailsCount) detailsCount.textContent = `${details.value.length.toLocaleString('en-US')} / ${INQUIRY_LIMITS.deliverables.toLocaleString('en-US')} characters`;
}
details.addEventListener('input', updateDetailsCount);
updateDetailsCount();

function fieldError(el, msg) {
  const id = `${el.id}-err`;
  const described = new Set((el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  let p = document.getElementById(id);
  if (msg) {
    if (!p) { p = document.createElement('p'); p.id = id; p.className = 'field__error'; el.insertAdjacentElement('afterend', p); }
    p.textContent = msg;
    el.setAttribute('aria-invalid', 'true');
    described.add(id);
  } else {
    p?.remove();
    el.removeAttribute('aria-invalid');
    described.delete(id);
  }
  if (described.size) el.setAttribute('aria-describedby', [...described].join(' '));
  else el.removeAttribute('aria-describedby');
}

function validate() {
  let first = null;
  for (const [name, rule] of Object.entries(rules)) {
    const el = form.elements[name];
    const msg = rule(el.value);
    fieldError(el, msg);
    if (msg && !first) first = el;
  }
  return first;
}

for (const name of Object.keys(rules)) {
  form.elements[name].addEventListener('input', (e) => {
    // Validate on Submit, then clear errors as the visitor corrects them. Inserting/removing a blur error can
    // move the next button or optional-details control between pointer-down and click, swallowing that click.
    if (e.target.getAttribute('aria-invalid') === 'true') fieldError(e.target, rules[name](e.target.value));
  });
}

function summary(data) {
  const label = typeSel.selectedOptions[0]?.textContent || data.type;
  const lines = [
    `Name: ${data.name}`, `Email: ${data.email}`, data.phone && `Phone: ${data.phone}`, data.company && `Company: ${data.company}`,
    `Project type: ${label}`, data.location && `Location: ${data.location}`, data.timing && `Timing: ${data.timing}`,
    data.budget && `Budget: ${data.budget}`, data.deliverables && `Needs and usage: ${data.deliverables}`,
    data.agency && `Agency or white-label: ${data.agency}`, data.decision && `Approvals: ${data.decision}`, data.source && `Found us via: ${data.source}`,
    data.visitIntent && `Website interest: ${data.visitIntent}`, data.visitSource && `Visit source: ${data.visitSource}`,
    data.visitCampaign && `Campaign: ${data.visitCampaign}`, data.visitEntry && `Entry page: ${data.visitEntry}`,
    data.visitContext && `Project or service viewed: ${data.visitContext}`,
  ].filter(Boolean);
  return lines.join('\n');
}

const sitekey = form.dataset.turnstileKey;
const verificationBox = document.getElementById('inquiry-verification');
let widgetId;
let token = '';
let loadingVerification = false;

function loadVerification() {
  if (!sitekey || widgetId !== undefined || loadingVerification) return;
  const render = () => {
    loadingVerification = false;
    try {
      widgetId = window.turnstile.render(verificationBox, {
        sitekey, action: 'inquiry', appearance: 'interaction-only',
        'response-field': false,
        callback: value => { token = value; if (errBox.dataset.verification) errBox.hidden = true; },
        'expired-callback': () => { token = ''; },
        'error-callback': () => { token = ''; },
      });
    } catch { widgetId = undefined; }
  };
  if (window.turnstile) { render(); return; }
  loadingVerification = true;
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  script.onload = render;
  script.onerror = () => { loadingVerification = false; script.remove(); };
  document.head.append(script);
}

function showVerificationError(message) {
  errBox.dataset.verification = 'true';
  errBox.textContent = message;
  errBox.hidden = false;
}

loadVerification();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errBox.hidden = true;
  delete errBox.dataset.verification;
  const invalid = validate();
  if (invalid) {
    errBox.textContent = 'Please fix the highlighted fields.';
    errBox.hidden = false;
    for (let parent = invalid.parentElement; parent && parent !== form; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    invalid.focus();
    track('form_error', { form: 'inquiry', field: invalid.name });
    return;
  }
  const data = Object.fromEntries(new FormData(form));
  if (data.website) return; // honeypot
  const btn = form.querySelector('button[type="submit"]');
  if (btn.disabled) return;
  if (sitekey && !token) {
    loadVerification();
    showVerificationError('Please wait for the verification check or complete it if prompted, then send your brief again.');
    return;
  }
  if (sitekey) data.turnstileToken = token;
  btn.disabled = true; btn.textContent = 'Sending…';
  let delivered = false;
  let result;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 19500);
    try {
      const res = await fetch('/api/inquiry', { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      result = await res.json();
      delivered = res.ok && (result?.ok === true || (res.status === 202 && result?.received === true));
    } finally { clearTimeout(timeout); }
  } catch { delivered = false; }
  btn.disabled = false; btn.textContent = 'Send Project Brief';
  if (result?.verification === 'invalid' || result?.verification === 'unavailable') {
    token = '';
    if (widgetId !== undefined) window.turnstile.reset(widgetId);
    showVerificationError(result.verification === 'invalid'
      ? 'Verification expired or could not be confirmed. Complete the check and send again.'
      : 'Verification is temporarily unavailable. Your brief is still here. Please try again.');
    return;
  }
  if (!delivered && widgetId !== undefined) { token = ''; window.turnstile.reset(widgetId); }
  if (delivered) {
    form.hidden = true;
    const done = document.getElementById('form-done');
    done.hidden = false; done.focus();
    if (result.lead !== true) return;
    const visit = cleanVisit(data);
    track('inquiry_submit', {
      type: data.type,
      delivery: 'server',
      landing_path: visit.visitEntry,
      visit_source: visit.visitSource,
      service_path: visit.visitContext,
    });
    return;
  }
  // Fallback: an unsent draft. The visitor chooses to open their email app; nothing is counted as submitted.
  const text = summary(data);
  const href = `mailto:${EMAIL}?subject=${encodeURIComponent(`Project inquiry: ${typeSel.selectedOptions[0]?.textContent || ''}`)}&body=${encodeURIComponent(text)}`;
  const link = document.getElementById('fallback-mailto');
  link.href = href;
  link.onclick = () => track('inquiry_draft_open', { type: data.type });
  document.getElementById('fallback-text').textContent = text;
  form.hidden = true;
  const fb = document.getElementById('form-fallback');
  fb.hidden = false; fb.focus();
  track('inquiry_draft_prepared', { type: data.type });
});

document.getElementById('fallback-copy')?.addEventListener('click', async () => {
  const status = document.getElementById('fallback-status');
  const text = `To: ${EMAIL}\n\n${document.getElementById('fallback-text').textContent}`;
  try { await navigator.clipboard.writeText(text); status.textContent = `Copied. Paste into an email to ${EMAIL}.`; track('inquiry_draft_copy'); } catch { status.textContent = 'Copy is not available here. Select the text below instead.'; }
});
document.getElementById('fallback-back')?.addEventListener('click', () => {
  document.getElementById('form-fallback').hidden = true;
  form.hidden = false;
  form.elements.name.focus();
});
