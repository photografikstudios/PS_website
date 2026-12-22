// /api/inquiry with a mocked email provider (no network, nothing sent): success, provider error and network failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/inquiry.js';
import { INQUIRY_LIMITS } from '../src/lib/inquiry-core.js';

const res = () => { const r = { code: 0, body: null, headers: {} }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; r.setHeader = (k, v) => { r.headers[k] = v; }; return r; };
const brief = { name: 'Pat Test', email: 'pat@example.com', type: 'architecture-design', deliverables: 'TEST brief' };

test('inquiry: no key -> 503 mailto fallback; provider error -> 502; network error -> 502; accepted -> 200 with reply_to', async () => {
  const realFetch = globalThis.fetch; const realKey = process.env.RESEND_API_KEY; const errs = []; const realErr = console.error; console.error = (...a) => errs.push(a.join(' '));
  try {
    delete process.env.RESEND_API_KEY;
    let r = res(); await handler({ method: 'POST', body: brief }, r);
    assert.deepEqual([r.code, r.body], [503, { ok: false, fallback: 'mailto' }]);
    process.env.RESEND_API_KEY = 'test-key-not-real';
    globalThis.fetch = async () => ({ ok: false, status: 422 });
    r = res(); await handler({ method: 'POST', body: brief }, r);
    assert.deepEqual([r.code, r.body], [502, { ok: false, fallback: 'mailto' }]);
    globalThis.fetch = async () => { throw new Error('ECONNRESET'); };
    r = res(); await handler({ method: 'POST', body: brief }, r);
    assert.deepEqual([r.code, r.body], [502, { ok: false, fallback: 'mailto' }]);
    let sent; globalThis.fetch = async (url, init) => { sent = { url, init }; return { ok: true, status: 200 }; };
    r = res(); await handler({ method: 'POST', body: { ...brief, visitIntent: 'architecture', visitSource: 'instagram', visitCampaign: 'builder-fall', visitEntry: '/architecture-design?private=bad' } }, r);
    assert.deepEqual([r.code, r.body], [200, { ok: true, lead: true }]);
    assert.ok(sent.init.signal instanceof AbortSignal, 'provider call has a timeout signal');
    const payload = JSON.parse(sent.init.body);
    assert.equal(sent.url, 'https://api.resend.com/emails');
    assert.match(payload.text, /visitIntent: architecture/); assert.match(payload.text, /visitSource: instagram/); assert.match(payload.text, /visitCampaign: builder-fall/); assert.ok(!payload.text.includes('private=bad'));
    assert.equal(payload.reply_to, 'pat@example.com'); assert.deepEqual(payload.to, ['info@photografikstudios.com']);
    assert.match(payload.subject, /Website inquiry: architecture-design from Pat Test/);
    assert.ok(!errs.join(' ').includes('Pat') && !errs.join(' ').includes('pat@example.com'), 'no inquiry content in logs');
    r = res(); await handler({ method: 'POST', body: { ...brief, email: 'not-an-email' } }, r);
    assert.equal(r.code, 400);
  } finally { globalThis.fetch = realFetch; console.error = realErr; if (realKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = realKey; }
});

test('inquiry refuses oversized fields without sending or silently truncating them', async () => {
  const realFetch = globalThis.fetch, realKey = process.env.RESEND_API_KEY;
  let calls = 0;
  try {
    process.env.RESEND_API_KEY = 'qc-mocked-not-real';
    globalThis.fetch = async () => { calls++; return { ok: true, status: 200 }; };
    for (const [name, limit] of Object.entries(INQUIRY_LIMITS)) {
      const r = res(); await handler({ method: 'POST', body: { ...brief, [name]: 'x'.repeat(limit + 1) } }, r);
      assert.equal(r.code, 400, name); assert.deepEqual(r.body.errors, [name]);
    }
    assert.equal(calls, 0, 'do not deliver an incomplete brief');
    const r = res(); await handler({ method: 'POST', body: { ...brief, deliverables: 'x'.repeat(INQUIRY_LIMITS.deliverables) } }, r);
    assert.equal(r.code, 200); assert.equal(calls, 1, 'the exact limit is accepted');
  } finally { globalThis.fetch = realFetch; if (realKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = realKey; }
});

test('inquiry email preserves project paragraphs and escapes their HTML', async () => {
  const realFetch = globalThis.fetch, realKey = process.env.RESEND_API_KEY;
  try {
    process.env.RESEND_API_KEY = 'qc-mocked-not-real'; let payload;
    globalThis.fetch = async (url, init) => { payload = JSON.parse(init.body); return { ok: true, status: 200 }; };
    const details = 'Project overview.\r\n\r\nWebsite & social.\n<script>not markup</script>';
    const r = res(); await handler({ method: 'POST', body: { ...brief, deliverables: details } }, r);
    assert.equal(r.code, 200);
    assert.ok(payload.text.includes('Project overview.\n\nWebsite & social.\n<script>not markup</script>'));
    assert.ok(payload.html.includes('Website &amp; social.\n&lt;script&gt;not markup&lt;/script&gt;'));
    assert.ok(!payload.html.includes('<script>'));
  } finally { globalThis.fetch = realFetch; if (realKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = realKey; }
});

test('contact review quarantines clear solicitations and lets legitimate briefs through', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.RESEND_API_KEY;
  try {
    process.env.RESEND_API_KEY = 'fixture';
    const emails = [];
    globalThis.fetch = async (url, opts) => {
      emails.push(JSON.parse(opts.body));
      return { ok: true };
    };
    const submit = async body => { const r = res(); await handler({ method: 'POST', body }, r); return r; };
    assert.deepEqual((await submit({ ...brief, deliverables: 'We need photography for our family office interiors in Sag Harbor.' })).body, { ok: true, lead: true });
    assert.match(emails.at(-1).subject, /^Website inquiry:/);
    const pitch = await submit({ ...brief, deliverables: 'I offer introductions to private backing for studios. Would you want to be introduced?' });
    assert.deepEqual([pitch.code, pitch.body], [202, { received: true }]);
    assert.match(emails.at(-1).subject, /^Website inquiry review:/);
    assert.equal(emails.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
  }
});
