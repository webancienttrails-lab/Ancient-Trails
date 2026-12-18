const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const axios = require('axios');
const Razorpay = require('razorpay');
const { Booking } = require('../dist/models/booking.model');
const { BookingPaymentSession } = require('../dist/models/bookingPaymentSession.model');
const { SmartCollectAccount } = require('../dist/models/smartCollect.model');
const { Tour } = require('../dist/models/tour.model');
const { TourDeparture } = require('../dist/models/tourDeparture.model');
const policy = require('../dist/services/booking/booking-review-policy');
const controller = require('../dist/controllers/bookingReview.controller');

function response() { return { headers: {}, set(key, value) { if (typeof key === 'object') Object.assign(this.headers, key); else this.headers[key] = value; return this; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } }; }
function query(value) { return { then(resolve, reject) { return Promise.resolve(typeof value === 'function' ? value() : value).then(resolve, reject); }, select() { return this; }, session() { return this; } }; }
function matches(doc, filter) {
  if (!doc) return false;
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(item => matches(doc, item));
    const actual = doc.get ? doc.get(key) : key.split('.').reduce((v, k) => v?.[k], doc);
    if (expected === null) return actual == null;
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !expected._bsontype) {
      if ('$gt' in expected) return actual > expected.$gt;
      if ('$lt' in expected) return actual < expected.$lt;
      if ('$exists' in expected) return (actual !== undefined) === expected.$exists;
    }
    return String(actual) === String(expected);
  });
}
function update(doc, changes) {
  const values = changes.$set || Object.fromEntries(Object.entries(changes).filter(([key]) => !key.startsWith('$')));
  for (const [key, value] of Object.entries(values)) doc.set(key, value);
  for (const key of Object.keys(changes.$unset || {})) doc.set(key, undefined);
  for (const [key, value] of Object.entries(changes.$push || {})) {
    const next = [...(doc.get(key) || []), ...(value.$each || [value])];
    doc.set(key, value.$slice ? next.slice(value.$slice) : next);
  }
  doc.updatedAt = new Date(Math.max(Date.now(), new Date(doc.updatedAt || 0).getTime() + 1));
  return doc;
}
function setup(t) {
  const previousJwt = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'fixture-review-encryption-secret';
  t.after(() => previousJwt === undefined ? delete process.env.JWT_SECRET : process.env.JWT_SECRET = previousJwt);
  for (const [key, value] of Object.entries({ FRONTEND_URL: 'https://fixture-tunnel.example.test', RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-secret', MSG91_AUTH_KEY: 'fixture-msg91' })) {
    const previous = process.env[key]; process.env[key] = value;
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
  const generated = policy.createReviewToken();
  const guest = { title: 'Ms', firstName: 'Review', lastName: 'Traveller', email: 'fixture@example.test', countryCode: '+91', mobileNumber: '9000000000', dateOfBirth: new Date('1990-01-01'), gender: 'Female', address: 'Fixture city', pincode: '411001' };
  const booking = new Booking({ tourId: 'TOURTEST', departureId: 'DEPTEST', bookingReference: 'AT-FIXTURE-001',
    totalGuest: 1, adultCount: 1, childCount: 0, accommodationDetails: { singleOccupancyOneRoom: 1 }, guestDetails: [guest],
    travellers: [{ ...guest, id: 'adult-1', type: 'adult' }], grandTotal: 10000, subtotal: 9500, depositAmount: 2500,
    balanceAmount: 10000, amountPaid: 0, paymentMode: 'offline', paymentMethod: 'cash', bookingStatus: 'payment_pending',
    pricingSnapshot: { departureId: 'DEPTEST', departureDate: new Date('2027-04-01'), accommodation: { optionTitle: 'Single occupancy' }, grandTotal: 10000 },
    updatedAt: new Date(), recoveryToken: 'private-recovery', confirmationToken: 'private-confirmation',
    bookingReview: { enabled: true, ...generated, termsAccepted: false, whatsappStatus: 'not_sent' } });
  const sessions = []; let orders = 0, reservations = 0, paymentFetches = 0;
  const lookup = t.mock.method(Booking, 'findOne', filter => query(() => matches(booking, filter) ? booking : null));
  t.mock.method(Booking, 'findById', id => query(() => String(id) === booking.id ? booking : null));
  t.mock.method(Booking, 'findOneAndUpdate', async (filter, changes) => matches(booking, filter) ? update(booking, changes) : null);
  t.mock.method(Booking, 'findByIdAndUpdate', async (_, changes) => update(booking, changes));
  t.mock.method(Booking, 'updateOne', async (filter, changes) => { if (matches(booking, filter)) update(booking, changes); return { modifiedCount: 1 }; });
  t.mock.method(Booking.prototype, 'save', async function () { return this; });
  t.mock.method(Tour, 'findOne', async () => ({ tourName: 'Fixture Heritage Tour', inclusions: [], exclusions: [] }));
  t.mock.method(SmartCollectAccount, 'exists', async () => false);
  t.mock.method(TourDeparture, 'findOneAndUpdate', async () => { reservations++; return { totalSeats: 100, seatsAvailable: 99 }; });
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }));
  t.mock.method(BookingPaymentSession, 'findOne', filter => query(() => sessions.find(session => matches(session, filter)) || null));
  t.mock.method(BookingPaymentSession, 'exists', async filter => sessions.some(session => matches(session, filter)));
  t.mock.method(BookingPaymentSession, 'create', async docs => { const session = new BookingPaymentSession(docs[0]); sessions.push(session); return [session]; });
  t.mock.method(BookingPaymentSession, 'updateOne', async (filter, changes) => { const session = sessions.find(doc => matches(doc, filter)); if (session) update(session, changes); });
  t.mock.method(BookingPaymentSession, 'findOneAndUpdate', async (filter, changes) => { const session = sessions.find(doc => matches(doc, filter)); return session ? update(session, changes) : null; });
  let payment = { amount: 2500 * 100, currency: 'INR', status: 'captured', order_id: 'order_review_1', method: 'upi' };
  let previousPayments = [], lookupFailure = false;
  t.mock.method(Razorpay.prototype, 'addResources', function () {
    this.orders = { create: async data => { orders++; assert.ok([1000000, 250000].includes(data.amount)); return { id: 'order_review_' + orders }; },
      fetchPayments: async () => { if (lookupFailure) throw Error('Provider unavailable'); return { items: previousPayments }; } };
    this.payments = { fetch: async () => { paymentFetches++; return payment; } };
  });
  const request = (body = {}, token = generated.token) => ({ params: { id: booking.id, token }, body });
  const acceptance = () => ({ termsAccepted: true, bookingVersion: policy.bookingReviewVersion(booking), termsVersion: policy.getReviewTermsVersion() });
  return { booking, generated, sessions, request, acceptance, lookup, counts: () => ({ orders, reservations, paymentFetches }),
    setPayment(value) { payment = { ...payment, ...value }; }, setPreviousPayments(items) { previousPayments = items; }, failPaymentLookup() { lookupFailure = true; } };
}

test('review tokens have 256 bits of randomness, hash at rest, and bounded expiry', () => {
  const tokens = Array.from({ length: 100 }, policy.createReviewToken);
  assert.equal(new Set(tokens.map(value => value.token)).size, 100);
  for (const { token, tokenHash, expiresAt } of tokens) {
    assert.match(token, /^[a-f0-9]{64}$/); assert.notEqual(tokenHash, token);
    assert.equal(tokenHash, policy.hashReviewToken(token)); assert.ok(expiresAt > new Date());
  }
});

test('online acceptance records the current booking and terms without creating a link', t => {
  const f = setup(t);
  f.booking.bookingReview = undefined;
  policy.recordOnlineTermsAcceptance(f.booking);
  const acceptedAt = +f.booking.bookingReview.acceptedAt;
  const review = policy.formatBookingReview(f.booking);
  assert.equal(review.termsAccepted, true);
  assert.equal(+review.confirmedAt, acceptedAt);
  assert.equal(review.acceptedBookingVersion, policy.bookingReviewVersion(f.booking));
  assert.equal(review.acceptedTermsVersion, policy.getReviewTermsVersion());
  assert.equal(review.linkStatus, 'not_generated');
  policy.recordOnlineTermsAcceptance(f.booking);
  assert.equal(+f.booking.bookingReview.acceptedAt, acceptedAt);
  assert.equal(f.booking.bookingReview.acceptanceHistory.length, 1);
  f.booking.grandTotal += 100;
  assert.equal(policy.formatBookingReview(f.booking).termsAccepted, false);
});

test('copy and resend recover the same encrypted active link after reloading', async t => {
  const f = setup(t);
  const created = response();
  await controller.generateBookingReviewLink(f.request(), created);
  const originalHash = f.booking.bookingReview.tokenHash;
  const originalExpiry = +f.booking.bookingReview.expiresAt;
  const ciphertext = f.booking.bookingReview.encryptedToken;
  assert.ok(ciphertext);
  assert.ok(!ciphertext.includes(created.body.data.url.split('/').pop()));
  for (const sendWhatsapp of [false, true]) {
    if (sendWhatsapp) t.mock.method(axios, 'post', async () => ({ data: { type: 'success', request_id: 'fixture' } }));
    const reused = response();
    await controller.generateBookingReviewLink(f.request({ reuseExisting: true, sendWhatsapp }), reused);
    assert.equal(reused.body.data.url, created.body.data.url);
    assert.equal(f.booking.bookingReview.tokenHash, originalHash);
    assert.equal(+f.booking.bookingReview.expiresAt, originalExpiry);
    assert.ok(!JSON.stringify(reused.body.data.bookingReview).includes(ciphertext));
  }
  await controller.revokeBookingReviewLink(f.request(), response());
  assert.equal(f.booking.bookingReview.encryptedToken, undefined);
});

test('links follow FRONTEND_URL across tunnel, production, and future domain changes', t => {
  const f = setup(t);
  for (const origin of ['https://fixture-tunnel.example.test', 'https://production.example.test', 'https://future.example.test/base']) {
    process.env.FRONTEND_URL = origin;
    assert.equal(policy.bookingReviewUrl(f.generated.token), origin + '/booking/review/' + f.generated.token);
  }
  process.env.FRONTEND_URL = '';
  assert.throws(() => policy.bookingReviewUrl(f.generated.token), /FRONTEND_URL/);
  process.env.FRONTEND_URL = 'https://user:secret@example.test';
  assert.throws(() => policy.bookingReviewUrl(f.generated.token), /FRONTEND_URL/);
});

test('public DTO is private, no-store and excludes unrelated access tokens and KYC URLs', async t => {
  const f = setup(t); const res = response();
  f.booking.travellers[0].kycDocuments = [{ id: 'doc', fileUrl: '/private/passport.pdf', documentType: 'passport', fileName: 'private.pdf' }];
  await controller.getBookingReview(f.request(), res);
  assert.match(res.headers['Cache-Control'], /no-store/);
  const serialized = JSON.stringify(res.body);
  for (const secret of [f.generated.token, f.generated.tokenHash, 'private-recovery', 'private-confirmation', 'passport.pdf']) assert.ok(!serialized.includes(secret));
  assert.equal(res.body.data.booking.bookingReference, 'AT-FIXTURE-001');
  assert.equal(res.body.data.booking.depositAmount, 2500);
});

test('expired, revoked, malformed and superseded tokens cannot read or confirm bookings', async t => {
  const f = setup(t);
  for (const token of ['short', '0'.repeat(64)]) await assert.rejects(controller.getBookingReview(f.request({}, token), response()), /invalid|unavailable/);
  f.booking.bookingReview.expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(controller.submitBookingReview(f.request(f.acceptance()), response()), /unavailable/);
  f.booking.bookingReview.expiresAt = new Date(Date.now() + 3600000); f.booking.bookingReview.revokedAt = new Date();
  await assert.rejects(controller.getBookingReview(f.request(), response()), /unavailable/);
  f.booking.bookingReview.revokedAt = null;
  const res = response(); await controller.generateBookingReviewLink(f.request(), res);
  assert.notEqual(f.booking.bookingReview.tokenHash, f.generated.tokenHash);
  assert.equal(f.booking.bookingReview.tokenHash, policy.hashReviewToken(res.body.data.url.split('/').pop()));
  await assert.rejects(controller.getBookingReview(f.request(), response()), /unavailable/);
});

test('server requires explicit acceptance of the displayed booking and current terms version', async t => {
  const f = setup(t);
  for (const body of [{}, { ...f.acceptance(), termsAccepted: false }, { ...f.acceptance(), bookingVersion: '0'.repeat(64) }, { ...f.acceptance(), termsVersion: 'old-version' }]) {
    await assert.rejects(controller.submitBookingReview(f.request(body), response()), /Accept|changed/);
    await assert.rejects(controller.createReviewPaymentOrder(f.request(body), response()), /Accept|changed/);
  }
  assert.equal(f.booking.bookingReview.termsAccepted, false);
  assert.equal(f.counts().orders, 0);
});

test('Submit Booking is idempotent and never creates payment, modifies prices or records money', async t => {
  const f = setup(t); const version = policy.bookingReviewVersion(f.booking);
  await controller.submitBookingReview(f.request(f.acceptance()), response());
  const acceptedAt = +f.booking.bookingReview.acceptedAt, confirmedAt = +f.booking.bookingReview.confirmedAt;
  await controller.submitBookingReview(f.request(f.acceptance()), response());
  assert.equal(+f.booking.bookingReview.acceptedAt, acceptedAt); assert.equal(+f.booking.bookingReview.confirmedAt, confirmedAt);
  assert.equal(f.booking.bookingReview.acceptanceHistory.length, 1);
  assert.equal(f.booking.bookingReview.acceptedBookingVersion, version);
  assert.equal(f.booking.paymentStatus, 'pending'); assert.equal(f.booking.amountPaid, 0); assert.equal(f.booking.grandTotal, 10000);
  assert.deepEqual(f.counts(), { orders: 0, reservations: 0, paymentFetches: 0 });
});

test('changing booking details invalidates acceptance; payment status updates retain it', async t => {
  const f = setup(t);
  await controller.submitBookingReview(f.request(f.acceptance()), response());
  const version = policy.bookingReviewVersion(f.booking);
  f.booking.amountPaid = 2500; f.booking.balanceAmount = 7500; f.booking.paymentStatus = 'paid';
  assert.equal(policy.bookingReviewVersion(f.booking), version);
  for (const [field, value] of [['grandTotal', 11000], ['hotelDetails', [{ hotel: 'Changed hotel' }]], ['guestDetails.0.firstName', 'Changed']]) {
    const old = f.booking.get(field); f.booking.set(field, value);
    assert.equal(policy.formatBookingReview(f.booking).termsAccepted, false);
    assert.equal(policy.formatBookingReview(f.booking).confirmedAt, null);
    f.booking.set(field, old);
  }
});

test('after an edit the stale screen cannot submit, and fresh acceptance creates a new audit entry', async t => {
  const f = setup(t); const oldAcceptance = f.acceptance();
  await controller.submitBookingReview(f.request(oldAcceptance), response());
  f.booking.guestDetails[0].firstName = 'Updated customer';
  f.booking.bookingReview.termsAccepted = false; f.booking.bookingReview.confirmedAt = null;
  await assert.rejects(controller.submitBookingReview(f.request(oldAcceptance), response()), /changed/);
  await controller.submitBookingReview(f.request(f.acceptance()), response());
  assert.equal(f.booking.bookingReview.termsAccepted, true);
  assert.equal(f.booking.bookingReview.acceptanceHistory.length, 2);
  assert.notEqual(f.booking.bookingReview.acceptanceHistory[0].bookingVersion, f.booking.bookingReview.acceptanceHistory[1].bookingVersion);
});

test('document and query updates persist invalidation and block edits during an active checkout', async t => {
  const f = setup(t); await controller.submitBookingReview(f.request(f.acceptance()), response());
  f.booking.$isNew = false;
  f.booking.guestDetails[0].firstName = 'Updated';
  const saveHook = Booking.schema.s.hooks._pres.get('save').find(hook => hook.fn.name === 'invalidateChangedReview').fn;
  f.booking.bookingReview.checkoutExpiresAt = new Date(Date.now() + 60000);
  assert.throws(() => saveHook.call(f.booking), /checkout is in progress/);
  f.booking.bookingReview.checkoutExpiresAt = null; saveHook.call(f.booking);
  assert.equal(f.booking.bookingReview.termsAccepted, false); assert.equal(f.booking.bookingReview.confirmedAt, null);
  const updateHook = Booking.schema.s.hooks._pres.get('findOneAndUpdate').find(hook => hook.fn.name === 'invalidateQueryReview').fn;
  const changes = { $set: { grandTotal: 12000 } };
  await updateHook.call({ getUpdate: () => changes, getFilter: () => ({ _id: f.booking._id }), getOptions: () => ({}), model: Booking, where() {} });
  assert.equal(changes.$set['bookingReview.termsAccepted'], false);
  assert.equal(changes.$set['bookingReview.confirmedAt'], null);
});

test('WhatsApp uses the registered lead number and exactly the six approved template variables', async t => {
  const f = setup(t); let payload;
  const send = t.mock.method(axios, 'post', async (_, body) => { payload = body; return { data: { type: 'success', request_id: 'fixture-request' } }; });
  const res = response(); await controller.generateBookingReviewLink(f.request({ sendWhatsapp: true, token: f.generated.token, recipientNumber: 'attacker' }), res);
  const template = payload.payload.template;
  assert.equal(template.name, 'booking_review_v2');
  assert.equal(template.language.code, 'en');
  assert.equal(send.mock.callCount(), 1, 'Send T&C sends only the review template, without another WhatsApp message');
  const recipient = template.to_and_components[0];
  assert.deepEqual(recipient.to, ['919000000000']);
  const values = Object.values(recipient.components).map(item => item.value);
  assert.deepEqual(values.slice(0, 3), ['Review Traveller', f.booking.id, 'Fixture Heritage Tour']);
  assert.match(values[3], /2027/); assert.match(values[4], /2,500/);
  assert.equal(values[5], res.body.data.url); assert.equal(values.length, 6);
  assert.equal(f.booking.bookingReview.whatsappStatus, 'sent');
});

test('provider failures are recorded without storing bearer links or provider payloads', async t => {
  const f = setup(t);
  t.mock.method(axios, 'post', async () => { throw new Error('Provider payload with secret ' + f.generated.token); });
  const res = response(); await controller.generateBookingReviewLink(f.request({ sendWhatsapp: true }), res);
  assert.equal(f.booking.bookingReview.whatsappStatus, 'failed');
  assert.ok(!f.booking.bookingReview.whatsappError.includes(f.generated.token));
  assert.ok(res.body.data.url); // Copy Link remains available even if MSG91 fails.
});

test('repeat Pay Now uses one order and one seat hold for the same booking version', async t => {
  const f = setup(t); const first = response(), second = response();
  await controller.createReviewPaymentOrder(f.request(f.acceptance()), first);
  await controller.createReviewPaymentOrder(f.request(f.acceptance()), second);
  assert.equal(first.body.data.checkout.orderId, second.body.data.checkout.orderId);
  assert.deepEqual(f.counts(), { orders: 1, reservations: 1, paymentFetches: 0 });
  assert.equal(f.sessions[0].bookingId.toString(), f.booking.id);
  assert.equal(f.sessions[0].reviewBookingVersion, f.booking.bookingReview.acceptedBookingVersion);
  assert.equal(f.booking.bookingReference, 'AT-FIXTURE-001'); assert.equal(f.booking.amountPaid, 0);
});

test('payment verification rejects other orders, bad signatures, wrong amount, currency, order binding and uncaptured funds', async t => {
  const f = setup(t); await controller.createReviewPaymentOrder(f.request(f.acceptance()), response());
  await assert.rejects(controller.verifyReviewPayment(f.request({ razorpay_order_id: 'other-order' }), response()), /does not belong/);
  const paymentId = 'pay_review_fixture', orderId = f.sessions[0].razorpayOrderId;
  const signature = crypto.createHmac('sha256', 'fixture-secret').update(orderId + '|' + paymentId).digest('hex');
  const payload = { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature };
  for (const [changes, pattern] of [[{ amount: 1 }, /amount/], [{ amount: 250000, currency: 'USD' }, /currency/], [{ currency: 'INR', order_id: 'wrong-order' }, /does not belong/], [{ order_id: orderId, status: 'created' }, /authorised/]]) {
    f.setPayment(changes);
    await assert.rejects(controller.verifyReviewPayment(f.request(payload), response()), pattern);
    assert.equal(f.booking.amountPaid, 0);
  }
  await assert.rejects(controller.verifyReviewPayment(f.request({ ...payload, razorpay_signature: '0'.repeat(64) }), response()), /signature/);
  assert.equal(f.booking.amountPaid, 0);
});

test('full payment uses the saved total, never a client supplied price', async t => {
  const f = setup(t); f.booking.paymentOption = 'full';
  const res = response(); await controller.createReviewPaymentOrder(f.request({ ...f.acceptance(), amount: 1, grandTotal: 1 }), res);
  assert.equal(res.body.data.checkout.amount, 1000000);
  assert.equal(res.body.data.checkout.amountRupees, 10000);
});

test('customer can select full payment without changing the accepted booking snapshot', async t => {
  const f = setup(t), version = policy.bookingReviewVersion(f.booking);
  const res = response(); await controller.createReviewPaymentOrder(f.request({ ...f.acceptance(), paymentOption: 'full' }), res);
  assert.equal(res.body.data.checkout.amount, 1000000);
  assert.equal(policy.bookingReviewVersion(f.booking), version);
  assert.equal(f.booking.paymentOption, 'advance');
});

test('offline choice records confirmation without charging or creating another booking', async t => {
  const f = setup(t);
  await controller.submitBookingReview(f.request({ ...f.acceptance(), paymentMethod: 'offline' }), response());
  assert.equal(f.booking.paymentMode, 'offline'); assert.equal(f.booking.amountPaid, 0);
  assert.ok(f.booking.bookingReview.confirmedAt); assert.equal(f.counts().orders, 0);
});

test('review bank transfer reuses the existing bank service after server terms validation', async t => {
  const f = setup(t), bank = require('../dist/controllers/smartCollect.controller');
  t.mock.method(bank, 'createReviewBankTransfer', async (req, res, id, authorize) => {
    res.setHeader('Cache-Control', 'no-store');
    assert.equal(id, f.booking.id); assert.deepEqual(req.body, { purpose: 'advance' });
    await authorize();
    assert.equal(f.booking.bookingReview.termsAccepted, true);
    res.json({ data: { accounts: [{ id: 'fixture-account', accountNumber: 'test-account' }], accessToken: 'private-bank-token' } });
  });
  const res = response(); await controller.createBookingReviewBankTransfer(f.request({ ...f.acceptance(), paymentOption: 'advance' }), res);
  assert.equal(res.body.data.accounts[0].id, 'fixture-account');
  assert.ok(!JSON.stringify(res.body).includes('private-bank-token'));
  assert.equal(f.booking.amountPaid, 0);
});

test('concurrent Pay Now requests cannot create competing orders or seat holds', async t => {
  const f = setup(t);
  const results = await Promise.allSettled([1, 2, 3].map(() => controller.createReviewPaymentOrder(f.request(f.acceptance()), response())));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(results.filter(result => result.status === 'rejected').every(result => result.reason.statusCode === 409));
  assert.equal(f.counts().orders, 1); assert.equal(f.counts().reservations, 1);
});

test('a provider status outage blocks replacement of an expired attempt', async t => {
  const f = setup(t); await controller.createReviewPaymentOrder(f.request(f.acceptance()), response());
  f.booking.holdExpiresAt = new Date(Date.now() - 1000); f.failPaymentLookup();
  await assert.rejects(controller.createReviewPaymentOrder(f.request(f.acceptance()), response()), /check the previous payment/);
  assert.equal(f.counts().orders, 1);
});

test('a late captured payment from an older booking version blocks a second charge', async t => {
  const f = setup(t); await controller.createReviewPaymentOrder(f.request(f.acceptance()), response());
  f.booking.holdExpiresAt = new Date(Date.now() - 1000); f.booking.bookingReview.checkoutExpiresAt = null;
  f.booking.guestDetails[0].firstName = 'Changed';
  f.setPreviousPayments([{ id: 'pay_previous', status: 'captured' }]);
  await assert.rejects(controller.createReviewPaymentOrder(f.request(f.acceptance()), response()), /reconciliation/);
  assert.equal(f.counts().orders, 1); assert.equal(f.booking.amountPaid, 0);
});

test('a valid payment settles the original booking once and verification replies remain private', async t => {
  const f = setup(t);
  // Confirmation delivery has its own regression suite; keep this fixture local.
  f.booking.emailBookingConfirmationStatus = 'sent'; f.booking.emailBookingConfirmationSentAt = new Date();
  f.booking.whatsappBookingConfirmationStatus = 'sent'; f.booking.whatsappBookingConfirmationSentAt = new Date();
  const events = require('../dist/services/notifications/notification-events.service');
  const lifecycle = require('../dist/services/booking/booking.payment-lifecycle');
  t.mock.method(events, 'queueBookingNotifications', () => {});
  t.mock.method(lifecycle, 'queueBookingPaymentLifecycle', () => {});
  await controller.createReviewPaymentOrder(f.request(f.acceptance()), response());
  const orderId = f.sessions[0].razorpayOrderId, paymentId = 'pay_review_fixture';
  const payload = { razorpay_order_id: orderId, razorpay_payment_id: paymentId,
    razorpay_signature: crypto.createHmac('sha256', 'fixture-secret').update(orderId + '|' + paymentId).digest('hex') };
  const res = response(); await controller.verifyReviewPayment(f.request(payload), res);
  assert.equal(res.body.data.booking.id, f.booking.id);
  assert.equal(f.booking.paymentStatus, 'paid'); assert.equal(f.booking.amountPaid, 2500); assert.equal(f.booking.balanceAmount, 7500);
  assert.equal(f.booking.bookingReview.checkoutExpiresAt, null);
  assert.ok(!JSON.stringify(res.body).includes('private-confirmation'));
  assert.ok(!JSON.stringify(res.body).includes('private-recovery'));
  const repeat = response(); await controller.verifyReviewPayment(f.request(payload), repeat);
  assert.equal(f.booking.amountPaid, 2500); assert.equal(f.booking.balanceAmount, 7500);
  assert.equal(f.counts().paymentFetches, 1); assert.equal(f.counts().orders, 1);
});
