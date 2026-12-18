const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { Booking } = require('../src/models/booking.model.ts');
const { BookingPaymentSession } = require('../src/models/bookingPaymentSession.model.ts');
const { BookingBalancePaymentSession } = require('../src/models/bookingBalancePaymentSession.model.ts');
const { BookingPaymentLinkRequest } = require('../src/models/bookingPaymentLinkRequest.model.ts');
const { SmartCollectAccount, SmartCollectTransfer } = require('../src/models/smartCollect.model.ts');
const policy = require('../src/services/booking/booking-review-policy.ts');
const { manualPaymentSchema, recordManualPayment } = require('../src/services/booking/manual-payment.service.ts');
const { getBookingReceipts } = require('../src/services/booking/booking.receipts.ts');

const query = value => ({ session() { return this; }, lean() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
const payload = overrides => manualPaymentSchema.parse({ requestKey: crypto.randomUUID(), method: 'upi', amount: 2500,
  paidAt: '2026-12-01T10:00:00.000Z', transactionReference: 'UTR12345678', payerName: 'Fixture Payer', bankName: 'Fixture Bank', notes: 'Account verified', verified: true, ...overrides });

function setup(t, values = {}) {
  const booking = new Booking({ tourId: 'TOURTEST', departureId: 'DEPTEST', tourScope: 'master', bookingReference: 'AT-MANUAL-1',
    paymentMethod: 'razorpay', paymentMode: 'online', amountPaid: 0, grandTotal: 10000, depositAmount: 2500,
    paymentOption: 'advance', balanceAmount: 10000, bookingStatus: 'payment_pending', paymentStatus: 'pending',
    totalGuest: 1, adultCount: 1, childCount: 0, guestDetails: [], travellers: [], ...values });
  policy.recordOnlineTermsAcceptance(booking);
  t.mock.method(Booking, 'findById', () => query(booking));
  let blocked = '';
  for (const [name, model] of [['initial', BookingPaymentSession], ['balance', BookingBalancePaymentSession], ['link', BookingPaymentLinkRequest], ['bank', SmartCollectAccount], ['received', SmartCollectTransfer]]) {
    t.mock.method(model, 'exists', () => query(blocked === name));
  }
  t.mock.method(Booking.prototype, 'save', async function () { return this; });
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async callback => callback(), endSession: async () => {} }));
  const hooks = { reserveSeats: t.mock.fn(async () => ({})), restoreSeats: t.mock.fn(async () => ({})), recordCollection: t.mock.fn(() => true) };
  return { booking, hooks, block: value => { blocked = value; }, record: input => recordManualPayment(booking.id, input, 'fixture-admin', hooks) };
}

for (const method of ['upi', 'neft', 'imps', 'rtgs', 'bank_transfer', 'cash', 'cheque']) {
  test(`${method} records receipt details, admin audit, balances and confirmation against saved pricing`, async t => {
    const f = setup(t);
    const result = await f.record(payload({ method }));
    assert.equal(result.duplicate, false);
    assert.equal(f.booking.amountPaid, 2500);
    assert.equal(f.booking.balanceAmount, 7500);
    assert.equal(f.booking.paymentStatus, 'paid');
    assert.equal(f.booking.bookingStatus, 'confirmed');
    assert.equal(f.booking.grandTotal, 10000);
    assert.equal(f.booking.paymentMethod, method);
    assert.equal(f.hooks.reserveSeats.mock.callCount(), 1);
    assert.equal(f.booking.offlinePaymentHistory.length, 1);
    const receipt = f.booking.offlinePaymentHistory[0];
    assert.equal(receipt.transactionReference, 'UTR12345678');
    assert.equal(receipt.recordedBy, 'fixture-admin');
    assert.equal(receipt.payerName, 'Fixture Payer');
    assert.equal(receipt.bankName, 'Fixture Bank');
    assert.equal(receipt.notes, 'Account verified');
    assert.equal(receipt.source, 'admin_received');
    assert.ok(receipt.recordedAt instanceof Date);
    assert.equal(receipt.paidAt.toISOString(), '2026-12-01T10:00:00.000Z');
  });
}

test('repeat requests are idempotent, but reused references and changed request details are rejected', async t => {
  const f = setup(t);
  const input = payload();
  const first = await f.record(input);
  const duplicate = await f.record(input);
  assert.equal(duplicate.receiptId, first.receiptId);
  assert.equal(duplicate.duplicate, true);
  assert.equal(f.booking.amountPaid, 2500);
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 1);
  await assert.rejects(f.record({ ...input, amount: 2000 }), /different receipt details/);
  await assert.rejects(f.record({ ...input, requestKey: crypto.randomUUID() }), /already recorded/);
});

test('partial receipts accumulate without reserving seats until the saved deposit is reached', async t => {
  const f = setup(t);
  await f.record(payload({ amount: 1000 }));
  assert.equal(f.booking.paymentStatus, 'pending');
  assert.equal(f.booking.bookingStatus, 'payment_pending');
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 0);
  await f.record(payload({ amount: 1500, transactionReference: 'SECOND123' }));
  assert.equal(f.booking.paymentStatus, 'paid');
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 1);
  await f.record(payload({ amount: 7500, transactionReference: 'FINAL123' }));
  assert.equal(f.booking.balanceAmount, 0);
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 1);
});

test('Full payment bookings confirm only when the saved full total is received', async t => {
  const f = setup(t, { paymentOption: 'full' });
  await f.record(payload());
  assert.equal(f.booking.bookingStatus, 'payment_pending');
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 0);
});

test('receipt recording preserves historical Razorpay identifiers and method', async t => {
  const f = setup(t, { amountPaid: 2500, paymentStatus: 'paid', bookingStatus: 'confirmed', paymentProvider: 'razorpay', paymentMethod: 'card', paymentId: 'pay_fixture' });
  await f.record(payload({ method: 'neft' }));
  assert.equal(f.booking.paymentProvider, 'razorpay');
  assert.equal(f.booking.paymentMethod, 'card');
  assert.equal(f.booking.paymentId, 'pay_fixture');
  assert.equal(f.booking.amountPaid, 5000);
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 0);
});

test('active provider collections and bank transactions cannot be bypassed by manual recording', async t => {
  for (const blocked of ['initial', 'balance', 'link', 'bank', 'received']) {
    await t.test(blocked, async t => {
      const f = setup(t); f.block(blocked);
      await assert.rejects(f.record(payload()), /provider checkout|already tracked/);
      assert.equal(f.booking.amountPaid, 0);
      assert.equal(f.booking.offlinePaymentHistory, undefined);
    });
  }
});

test('overpayments and unavailable seats never apply a receipt', async t => {
  const f = setup(t);
  await assert.rejects(f.record(payload({ amount: 10001 })), /outstanding balance/);
  f.hooks.reserveSeats.mock.mockImplementation(async () => null);
  await assert.rejects(f.record(payload()), /Seats are unavailable/);
  assert.equal(f.booking.amountPaid, 0);
  assert.equal(f.booking.offlinePaymentHistory, undefined);
});

test('pending or stale terms allow receipt entry without confirming the booking or reserving seats', async t => {
  const f = setup(t);
  f.booking.bookingReview.termsAccepted = false;
  await f.record(payload({ amount: 10000 }));
  assert.equal(f.booking.amountPaid, 10000);
  assert.equal(f.booking.balanceAmount, 0);
  assert.equal(f.booking.offlinePaymentHistory.length, 1);
  assert.equal(f.booking.bookingStatus, 'payment_pending');
  assert.equal(f.booking.paymentStatus, 'pending');
  assert.equal(f.hooks.reserveSeats.mock.callCount(), 0);
});

test('receipt generation includes the bank reference and does not count airfare collections twice', async t => {
  const f = setup(t);
  const recorded = await f.record(payload());
  f.booking.collectionHistory = [{ paymentId: recorded.receiptId, amount: 2500, airfareAmount: 0, paidAt: new Date() }];
  for (const model of [BookingPaymentSession, BookingBalancePaymentSession, BookingPaymentLinkRequest, SmartCollectTransfer]) t.mock.method(model, 'find', () => query([]));
  const receipts = await getBookingReceipts(f.booking);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].amount, 2500);
  assert.equal(receipts[0].transactionId, 'UTR12345678');
  assert.equal(receipts[0].balanceAfterPayment, 7500);
  assert.equal(receipts[0].description, 'Admin verified payment');
});

test('manual verification, whole-rupee amounts, valid dates and references are mandatory', () => {
  for (const changes of [{ verified: false }, { amount: 0 }, { amount: 1.25 }, { paidAt: 'bad-date' },
    { paidAt: '2099-01-01T00:00:00Z' }, { transactionReference: '' }, { transactionReference: 'pay_provider' }]) {
    assert.throws(() => payload(changes));
  }
});

test('cash can be recorded without a bank reference while cheque requires its number', async t => {
  const f = setup(t, { paymentMethod: 'cash', paymentMode: 'offline' });
  const first = payload({ method: 'cash', amount: 1000, transactionReference: '' });
  await f.record(first);
  assert.equal((await f.record(first)).duplicate, true);
  await f.record(payload({ method: 'cash', amount: 1500, transactionReference: '' }));
  assert.equal(f.booking.amountPaid, 2500);
  assert.equal(f.booking.offlinePaymentHistory.length, 2);
  assert.equal(f.booking.offlinePaymentHistory[0].method, 'Cash');
  assert.throws(() => payload({ method: 'cheque', transactionReference: '' }), /Cheque number is required/);
});

test('the admin receipt handler authenticates the recorder and returns the committed booking', async t => {
  const f = setup(t);
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'fixture-manual-payment-secret';
  t.after(() => previous === undefined ? delete process.env.JWT_SECRET : process.env.JWT_SECRET = previous);
  const jwt = require('jsonwebtoken');
  const token = jwt.sign({ userId: 'fixture-admin', roles: ['admin'] }, process.env.JWT_SECRET);
  const { recordAdminBookingReceipt } = require('../src/controllers/booking.controller.ts');
  t.mock.method(Booking, 'findOneAndUpdate', async () => f.booking);
  t.mock.method(Booking, 'updateOne', async () => ({ modifiedCount: 1 }));
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await recordAdminBookingReceipt({ params: { id: f.booking.id }, headers: { authorization: 'Bearer ' + token }, body: payload({ amount: 1000 }) }, response);
  assert.equal(response.code, 201);
  assert.equal(response.body.data.booking.amountPaid, 1000);
  assert.equal(response.body.data.booking.paymentStatus, 'pending');
  assert.equal(response.body.data.booking.manualPaymentReceipts[0].transactionReference, 'UTR12345678');
  assert.equal(f.booking.offlinePaymentHistory[0].recordedBy, 'fixture-admin');
  await assert.rejects(recordAdminBookingReceipt({ params: { id: f.booking.id }, headers: {}, body: payload() }, response), /sign in/);
});
