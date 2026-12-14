const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
function compile(filename) { return ts.transpileModule(fs.readFileSync(path.join(root, filename), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText; }
function loadApi(fetch, window = {}) {
  const exports = {};
  vm.runInNewContext(compile('lib/booking-review.ts'), { exports, fetch, window, AbortSignal, Error, document: {} });
  return exports;
}
function elements(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ');
  if (node && typeof node === 'object') return text(node.props?.children);
  return node == null ? '' : String(node);
}
function render({ accepted = false, confirmed = false, paid = false, busy = false } = {}) {
  const booking = { id: 'fixture-booking', bookingReference: 'AT-REVIEW-1', adultCount: 1, childCount: 0, paymentStatus: paid ? 'paid' : 'pending',
    paymentOption: 'advance', totalGuest: 1, guestDetails: [], travellers: [{ title: 'Ms', firstName: 'Fixture', lastName: 'Traveller', countryCode: '+91', mobileNumber: '9000000000', email: 'fixture@example.test', address: 'Fixture address', dateOfBirth: '1990-01-01' }],
    accommodationDetails: { singleOccupancyOneRoom: 1 }, grandTotal: 10000, depositAmount: 2500, balanceAmount: 10000, amountPaid: 0,
    pricingSnapshot: { departureDate: '2027-04-01', returnDate: '2027-04-03', accommodation: { optionTitle: 'Single occupancy' } } };
  const data = { booking, tour: { name: 'Fixture Heritage Tour' }, review: { bookingVersion: 'a'.repeat(64), termsVersion: '2020-05-31', confirmedAt: confirmed ? '2026-12-14' : null }, termsHref: '/terms-and-conditions' };
  const states = [data, accepted, busy, '', '', false, []]; let index = 0;
  const exports = {};
  const imported = id => {
    if (id === 'react') return { useState: () => [states[index++], () => {}], useCallback: fn => fn, useEffect: () => {}, useRef: () => ({ current: false }) };
    if (id === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (id === 'next/link') return { default: 'a' };
    if (id.includes('booking-review')) return {};
    return new Proxy({}, { get: (_, key) => key });
  };
  vm.runInNewContext(compile('components/booking-review-page.tsx'), { exports, require: imported, Intl, Date });
  return exports.BookingReviewPage({ token: 'a'.repeat(64) });
}

test('both actions require terms; Submit stays disabled after confirmation and Pay after payment', () => {
  for (const state of [{}, { accepted: true }, { accepted: true, busy: true }, { accepted: true, confirmed: true }, { accepted: true, paid: true }]) {
    const nodes = elements(render(state));
    const buttons = nodes.filter(node => node.type === 'Button');
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].props.disabled, !state.accepted || Boolean(state.busy) || Boolean(state.confirmed));
    assert.equal(buttons[1].props.disabled, !state.accepted || Boolean(state.busy) || Boolean(state.paid));
    const checkbox = nodes.find(node => node.type === 'input' && node.props.type === 'checkbox');
    assert.equal(checkbox.props.checked, Boolean(state.accepted));
  }
});

test('page renders persisted booking fields, traveller details, pricing, and the real terms link', () => {
  const nodes = elements(render());
  const rows = nodes.filter(node => node.type?.name === 'Row');
  assert.equal(rows.find(row => row.props.label === 'Booking reference').props.value, 'AT-REVIEW-1');
  assert.equal(rows.find(row => row.props.label === 'First name').props.value, 'Fixture');
  assert.match(rows.find(row => row.props.label === 'Deposit amount').props.value, /2,500/);
  assert.match(rows.find(row => row.props.label === 'Outstanding balance').props.value, /10,000/);
  const terms = nodes.find(node => node.type === 'a' && node.props.href === '/terms-and-conditions');
  assert.equal(terms.props.rel, 'noopener noreferrer');
  assert.match(text(render()), /No payment|without taking payment/);
});

test('review requests use same-origin proxy, omit cookies and forbid caching', async () => {
  let request;
  const api = loadApi(async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ success: true, data: { fixture: true } }) }; });
  await api.bookingReviewRequest('a'.repeat(64), 'submit', { termsAccepted: true, bookingVersion: 'b'.repeat(64) });
  assert.equal(request.url, '/api/booking-review/' + 'a'.repeat(64) + '/submit');
  assert.equal(request.options.credentials, 'omit'); assert.equal(request.options.cache, 'no-store'); assert.equal(request.options.referrerPolicy, 'no-referrer');
});

test('expired and stale links preserve server error codes for the UI', async () => {
  for (const status of [409, 410]) {
    const api = loadApi(async () => ({ ok: false, status, json: async () => ({ success: false, message: 'Review again' }) }));
    await assert.rejects(api.bookingReviewRequest('a'.repeat(64)), error => error.status === status && error.message === 'Review again');
  }
});

test('Pay Now sends signed gateway proof to review verification and checks booking ownership', async () => {
  const calls = []; let options;
  const checkout = { key: 'rzp_test', orderId: 'order_fixture', amount: 250000, amountRupees: 2500, currency: 'INR', prefill: {} };
  const api = loadApi(async (url, request) => {
    calls.push({ url, body: JSON.parse(request.body) });
    return { ok: true, json: async () => ({ success: true, data: url.endsWith('/order') ? { checkout } : { booking: { id: 'booking-fixture', paymentStatus: 'paid' } } }) };
  }, { Razorpay: class { constructor(value) { options = value; } on() {} open() { options.handler({ razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'proof' }); } } });
  assert.equal(await api.payBookingReview('a'.repeat(64), { termsAccepted: true, bookingVersion: 'version', termsVersion: 'terms' }, 'booking-fixture'), true);
  assert.equal(calls.length, 2); assert.equal(calls[0].body.termsAccepted, true);
  assert.ok(calls[1].url.endsWith('/payment/verify')); assert.equal(calls[1].body.razorpay_signature, 'proof');
});

test('gateway dismissal cancels the order and never records a successful payment', async () => {
  const calls = []; let options;
  const api = loadApi(async (url, request) => {
    calls.push({ url, body: JSON.parse(request.body) });
    return { ok: true, json: async () => ({ success: true, data: { checkout: { orderId: 'order_fixture', prefill: {} } } }) };
  }, { Razorpay: class { constructor(value) { options = value; } on() {} open() { options.modal.ondismiss(); } } });
  assert.equal(await api.payBookingReview('a'.repeat(64), { termsAccepted: true }, 'booking-fixture'), false);
  assert.equal(calls.length, 2); assert.ok(calls[1].url.endsWith('/payment/cancel'));
  assert.ok(!calls.some(call => call.url.endsWith('/payment/verify')));
});

test('checkout constructor failure cancels its unused order', async () => {
  const actions = [];
  const api = loadApi(async (url) => {
    actions.push(url);
    return { ok: true, json: async () => ({ success: true, data: { checkout: { orderId: 'order_fixture', prefill: {} } } }) };
  }, { Razorpay: class { constructor() { throw Error('Cannot open checkout'); } } });
  await assert.rejects(api.payBookingReview('a'.repeat(64), { termsAccepted: true }, 'booking-fixture'), /Cannot open checkout/);
  assert.equal(actions.length, 2); assert.ok(actions[1].endsWith('/payment/cancel'));
});

test('proxy cannot forward arbitrary API paths and does not forward caller credentials', async () => {
  const exports = {}; const requests = [];
  vm.runInNewContext(compile('app/api/booking-review/[token]/[[...action]]/route.ts'), {
    exports, require: () => ({ apiBaseUrl: 'http://backend.fixture.test' }), Response, AbortSignal,
    fetch: async (url, options) => { requests.push({ url, options }); return Response.json({ success: true, data: {} }); },
  });
  const context = action => ({ params: Promise.resolve({ token: 'a'.repeat(64), action }) });
  const denied = await exports.POST(new Request('http://fixture.test', { method: 'POST', body: '{}' }), context(['admin', 'bookings']));
  assert.equal(denied.status, 404); assert.equal(requests.length, 0);
  const allowed = await exports.POST(new Request('http://fixture.test', { method: 'POST', headers: { Cookie: 'secret', Authorization: 'Bearer secret' }, body: '{}' }), context(['submit']));
  assert.equal(allowed.status, 200); assert.equal(requests.length, 1);
  assert.equal(requests[0].options.headers.Cookie, undefined); assert.equal(requests[0].options.headers.Authorization, undefined);
  assert.equal(allowed.headers.get('Cache-Control'), 'private, no-store');
});
