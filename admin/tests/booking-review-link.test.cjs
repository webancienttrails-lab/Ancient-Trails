const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../components/booking-review-link.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function nodes(value) {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object') return [];
  return [value, ...nodes(value.props?.children)];
}
function text(value) {
  if (Array.isArray(value)) return value.map(text).join('');
  return value && typeof value === 'object' ? text(value.props?.children) : value == null ? '' : String(value);
}
function render(review, compact = false) {
  const requests = [], copies = [];
  const url = 'https://fixture.example/booking/review/' + 'a'.repeat(64);
  const exports = {};
  vm.runInNewContext(compiled, { exports, Date, URL, navigator: { clipboard: { writeText: async value => copies.push(value) } }, require(id) {
    if (id === 'react') return { useState: initial => [initial, () => {}] };
    if (id === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (id.includes('/ui/toast')) return { useToast: () => ({ success() {}, error() {} }) };
    if (id.includes('/lib/bookings')) return {
      generateAdminBookingReviewLink: async (id, options) => { requests.push({ id, options }); return { data: { url, bookingReview: review } }; },
    };
    return new Proxy({}, { get: (_, key) => key });
  } });
  const tree = exports.BookingReviewLink({ booking: { id: 'fixture', updatedAt: 'fixture-update', bookingReview: review }, compact });
  return { buttons: nodes(tree).filter(node => node.type === 'Button'), tree, requests, copies, url };
}
const active = {
  linkStatus: 'active', expiresAt: '2099-01-01', whatsappStatus: 'not_sent',
  termsAccepted: false, acceptedAt: '2026-12-18', acceptedTermsVersion: '2020-05-31', confirmedAt: '2026-12-18',
};

test('existing links show only copy, resend, and destructive revoke actions', () => {
  const view = render(active);
  assert.deepEqual(view.buttons.map(button => text(button)), ['Copy Link', 'Resend Link', 'Revoke Link']);
  assert.equal(view.buttons[2].props.variant, 'destructive');
  assert.equal(view.buttons[0].props.disabled, false);
});

test('copy after reloading retrieves the existing link and resend reuses it', async () => {
  const view = render(active);
  await view.buttons[0].props.onClick();
  // Click handlers intentionally discard promises; finish their queued work.
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(view.copies, [view.url]);
  assert.equal(view.requests[0].options.reuseExisting, true);
  assert.equal(view.requests[0].options.sendWhatsapp, false);
  view.buttons[1].props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.requests[1].options.reuseExisting, true);
  assert.equal(view.requests[1].options.sendWhatsapp, true);
});

test('online acceptance displays without claiming that a review link exists', () => {
  const view = render({ ...active, termsAccepted: true, linkStatus: 'not_generated', expiresAt: null });
  assert.match(text(view.tree), /Confirmed/);
  assert.match(text(view.tree), /Accepted/);
  assert.match(text(view.tree), /Not generated/);
  assert.equal(view.buttons.length, 0);
  const accordion = nodes(view.tree).find(node => node.type === 'details');
  assert.ok(accordion);
  assert.ok(nodes(accordion).some(node => node.type === 'summary' && text(node) === 'Customer Review & Confirmation'));
});

test('expired or revoked links can be generated again', () => {
  for (const linkStatus of ['expired', 'revoked']) {
    assert.deepEqual(render({ ...active, linkStatus }).buttons.map(button => text(button)), ['Generate Link', 'Send via WhatsApp']);
  }
  for (const linkStatus of ['active', 'expired', 'revoked', 'not_generated']) {
    for (const compact of [false, true]) {
      const accepted = render({ ...active, linkStatus, termsAccepted: true }, compact);
      assert.ok(!nodes(accepted.tree).some(node => node.type === 'Button' || node.type === 'button'));
    }
  }
});
