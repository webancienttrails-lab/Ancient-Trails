const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { Booking } = require('../dist/models/booking.model');
const { BookingCancellationRequest } = require('../dist/models/bookingCancellationRequest.model');
const { BookingPaymentSession } = require('../dist/models/bookingPaymentSession.model');
const { BookingPaymentLinkRequest } = require('../dist/models/bookingPaymentLinkRequest.model');
const { TourDeparture } = require('../dist/models/tourDeparture.model');
const bookings = require('../dist/controllers/booking.controller');
const notifications = require('../dist/services/notifications/notification-events.service');
const api = require('../dist/controllers/bookingCancellationRequest.controller');

function query(value) { return { session: async () => value, lean: async () => value?.toObject?.() || value, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } }; }
function setup(t, gatewayMode = 'disabled') {
  const booking = new Booking({ tourId: 'FIXTURE', departureId: 'FIXTURE-DEP', totalGuest: 3, adultCount: 3, childCount: 0,
    guestDetails: [], childDetails: [], travellers: [1, 2, 3].map(n => ({ id: `adult-${n}`, type: 'adult', firstName: `Guest ${n}` })),
    accommodationDetails: {}, bookingStatus: 'confirmed', paymentStatus: 'paid', paymentMode: 'online', paymentProvider: 'razorpay',
    paymentId: 'pay_fixture', amountPaid: 30000, grandTotal: 45000, subtotal: 42000, gstAmount: 3000 });
  let record = null, released = 0, refundCalls = 0, gatewayCalls = 0;
  const refunds = [];
  let queue = Promise.resolve();
  t.mock.method(bookings, 'withBookingCollectionLock', async (_, action) => {
    const result = queue.then(action); queue = result.catch(() => {}); return result;
  });
  t.mock.method(Booking, 'findOne', async () => booking);
  t.mock.method(Booking, 'findById', () => query(booking));
  t.mock.method(booking, 'save', async () => booking);
  t.mock.method(BookingCancellationRequest, 'findOne', async () => record);
  t.mock.method(BookingCancellationRequest, 'findById', () => query(record));
  t.mock.method(BookingCancellationRequest, 'create', async data => {
    record = new BookingCancellationRequest(data);
    t.mock.method(record, 'save', async () => record);
    return record;
  });
  t.mock.method(BookingCancellationRequest, 'findOneAndUpdate', async (filter, update) => {
    if (filter.status !== record.status) return null;
    Object.assign(record, update.$set);
    for (const key of Object.keys(update.$unset || {})) record[key] = undefined;
    return record;
  });
  t.mock.method(BookingCancellationRequest, 'updateOne', async (_, update) => { Object.assign(record, update.$set); });
  t.mock.method(mongoose, 'startSession', async () => ({ async withTransaction(action) { await action(); }, async endSession() {} }));
  t.mock.method(TourDeparture, 'findOne', async () => ({ departureDate: new Date('2099-12-22') }));
  t.mock.method(bookings, 'restoreDepartureSeats', async (_, count) => { released += count; return {}; });
  t.mock.method(BookingPaymentSession, 'updateMany', async () => ({}));
  t.mock.method(BookingPaymentLinkRequest, 'updateMany', async () => ({}));
  t.mock.method(notifications, 'queueBookingNotifications', () => {});
  t.mock.method(bookings, 'createRazorpayClient', () => {
    gatewayCalls++;
    if (gatewayMode === 'disabled') throw Error('Offline cancellation must not contact Razorpay');
    return { payments: {
      async fetch() { return { currency: 'INR', status: 'captured', amount: 3000000, amount_refunded: 0 }; },
      async refund(paymentId, data) {
        refundCalls++;
        const refund = { id: `rfnd_fixture_${refundCalls}`, payment_id: paymentId, amount: data.amount, receipt: data.receipt, currency: 'INR', status: gatewayMode === 'pending' ? 'pending' : 'processed' };
        if (gatewayMode !== 'unknown') refunds.push(refund);
        if (gatewayMode === 'timeout' || gatewayMode === 'unknown') throw Error('Synthetic ambiguous timeout');
        return refund;
      },
      async fetchMultipleRefund() { return { items: refunds }; },
    }, refunds: { async fetch(id) { return { ...refunds.find(item => item.id === id), status: 'processed' }; } } };
  });
  const body = { idempotencyKey: crypto.randomUUID(), travellerIds: ['adult-1'], reason: 'Guest cannot travel', chargePercentage: 20,
    requestedBy: 'Admin', notes: 'Manual decision', refundMode: 'offline', refundAmount: 5000, refundMethod: 'neft', refundStatus: 'pending', refundReference: '' };
  const response = () => ({ setHeader() {}, status() { return this; }, json(value) { this.body = value; } });
  const cancel = async values => { const res = response(); await api.cancelAdminBookingGuests({ params: { id: booking.id }, body: { ...body, ...values } }, res); return res; };
  return { booking, body, cancel, response, get record() { return record; }, get released() { return released; }, get refundCalls() { return refundCalls; }, get gatewayCalls() { return gatewayCalls; } };
}

test('offline cancellation of a gateway-paid booking releases only selected seats with no gateway calls', async t => {
  const f = setup(t);
  const res = await f.cancel();
  assert.equal(f.gatewayCalls, 0); assert.equal(f.released, 1);
  assert.equal(f.booking.bookingStatus, 'confirmed'); assert.equal(f.booking.paymentStatus, 'paid');
  assert.equal(f.booking.amountPaid, 30000); assert.equal(f.booking.cancellationHistory[0].refundStatus, 'pending');
  assert.equal(res.body.data.booking.travellers[0].status, 'cancelled');
  assert.equal(res.body.data.booking.travellers[1].status, 'active');
  assert.equal(res.body.data.booking.activeGuestCount, 2);
});

test('repeat and concurrent cancellation requests neither refund nor release the same guest twice', async t => {
  const f = setup(t);
  await Promise.all([f.cancel(), f.cancel()]); await f.cancel();
  assert.equal(f.released, 1); assert.equal(f.booking.cancellationHistory.length, 1); assert.equal(f.refundCalls, 0);
  await assert.rejects(f.cancel({ idempotencyKey: crypto.randomUUID() }), /already cancelled/);
});

test('cancelling the remaining guests changes booking status and releases only remaining seats', async t => {
  const f = setup(t); await f.cancel();
  await f.cancel({ idempotencyKey: crypto.randomUUID(), travellerIds: ['adult-2', 'adult-3'], refundAmount: 0 });
  assert.equal(f.booking.bookingStatus, 'cancelled'); assert.equal(f.released, 3);
  assert.equal(f.booking.cancellationHistory.length, 2); assert.equal(f.booking.paymentStatus, 'paid');
});

test('offline refund status is independent, cannot exceed paid funds and cannot be rolled back after completion', async t => {
  const f = setup(t); await f.cancel();
  await api.updateGuestCancellationRefund({ params: { id: f.booking.id, actionId: f.body.idempotencyKey }, body: { refundStatus: 'paid', refundReference: 'NEFT-RECEIPT' } }, f.response());
  assert.equal(f.booking.cancellationHistory[0].refundStatus, 'paid'); assert.equal(f.gatewayCalls, 0); assert.equal(f.released, 1);
  await assert.rejects(api.updateGuestCancellationRefund({ params: { id: f.booking.id, actionId: f.body.idempotencyKey }, body: { refundStatus: 'failed' } }, f.response()), /cannot be reversed/);
  await assert.rejects(f.cancel({ idempotencyKey: crypto.randomUUID(), travellerIds: ['adult-2'], refundAmount: 26000 }), /remaining recorded payment/);
});

test('online cancellation keeps pending refunds separate and verifies completion without a second payment', async t => {
  const f = setup(t, 'pending');
  await f.cancel({ travellerIds: ['adult-1', 'adult-2', 'adult-3'], refundMode: 'razorpay', refundAmount: 30000 });
  assert.equal(f.refundCalls, 1); assert.equal(f.booking.bookingStatus, 'cancelled'); assert.equal(f.booking.paymentStatus, 'paid');
  assert.equal(f.booking.cancellationHistory[0].refundStatus, 'pending');
  await api.updateGuestCancellationRefund({ params: { id: f.booking.id, actionId: f.body.idempotencyKey }, body: {} }, f.response());
  assert.equal(f.booking.cancellationHistory[0].refundStatus, 'paid'); assert.equal(f.booking.paymentStatus, 'refunded'); assert.equal(f.refundCalls, 1);
});

test('ambiguous gateway responses reconcile a saved receipt instead of issuing a duplicate refund', async t => {
  const f = setup(t, 'timeout'); const input = { refundMode: 'razorpay' };
  await assert.rejects(f.cancel(input), /did not confirm/);
  assert.equal(f.refundCalls, 1); assert.equal(f.released, 0);
  await f.cancel(input);
  assert.equal(f.refundCalls, 1); assert.equal(f.released, 1); assert.equal(f.booking.cancellationHistory[0].refundStatus, 'paid');
  assert.equal(f.booking.cancellationHistory[0].refundSegments[0].paymentId, 'pay_fixture');
  await api.updateGuestCancellationRefund({ params: { id: f.booking.id, actionId: f.body.idempotencyKey }, body: {} }, f.response());
  assert.equal(f.refundCalls, 1);
});

test('an unconfirmed prior attempt is never blindly resent and unknown guests cannot be cancelled', async t => {
  const f = setup(t, 'unknown');
  await assert.rejects(f.cancel({ travellerIds: ['another-booking-guest'] }), /does not belong/);
  await assert.rejects(f.cancel({ refundMode: 'razorpay' }), /did not confirm/);
  await assert.rejects(f.cancel({ refundMode: 'razorpay' }), /unconfirmed/);
  assert.equal(f.refundCalls, 1); assert.equal(f.released, 0);
});

test('mixed online refund results retain commitments for processed and pending segments', () => {
  const booking = { cancellationHistory: [{ id: 'mixed', refundMode: 'razorpay', refundStatus: 'failed', refundAmount: 9000,
    refundSegments: [{ amountPaise: 200000, status: 'processed' }, { amountPaise: 300000, status: 'pending' }, { amountPaise: 400000, status: 'failed' }] },
    { id: 'manual', refundMode: 'offline', refundStatus: 'failed', refundAmount: 1000 }] };
  assert.equal(api.committedBookingRefunds(booking), 5000);
  assert.equal(api.committedBookingRefunds(booking, 'mixed'), 0);
});
