const test = require('node:test');
const assert = require('node:assert/strict');
const { Booking } = require('../src/models/booking.model.ts');
const axios = require('axios');
const { notifyBookingPaymentDetails, paymentDetailsPayable, transactionalConsentUpdate } = require('../src/services/booking/payment-details-whatsapp.service.ts');

function setup(t, values = {}) {
  const previousKey = process.env.MSG91_AUTH_KEY;
  process.env.MSG91_AUTH_KEY = 'fixture-secret';
  t.after(() => previousKey === undefined ? delete process.env.MSG91_AUTH_KEY : process.env.MSG91_AUTH_KEY = previousKey);
  const booking = new Booking({ tourId: 'FIXTURE', bookingReference: 'AT-FIXTURE', paymentMethod: 'razorpay',
    grandTotal: 10000, depositAmount: 2500, amountPaid: 0, paymentOption: 'advance',
    paymentStatus: 'pending', bookingStatus: 'payment_pending',
    whatsappTransactionalConsent: true, whatsappTransactionalConsentAt: new Date(),
    guestDetails: [{ firstName: 'Test', lastName: 'Customer', countryCode: '+91', mobileNumber: '9000000000' }], ...values });
  t.mock.method(Booking, 'findById', async () => booking);
  const writes = [];
  function apply(changes) {
    writes.push(changes);
    for (const [field, value] of Object.entries(changes.$set || {})) booking.set(field, value);
    for (const [field, value] of Object.entries(changes.$push || {})) booking.set(field, [...(booking.get(field) || []), ...value.$each].slice(value.$slice));
  }
  t.mock.method(Booking, 'updateOne', async (_, changes) => { apply(changes); return { modifiedCount: 1 }; });
  t.mock.method(Booking, 'findOneAndUpdate', async (filter, changes) => {
    if (booking.paymentDetailsWhatsapp?.status === 'sending') return null;
    if (filter['paymentDetailsWhatsapp.automaticAttemptedAt'] && booking.paymentDetailsWhatsapp?.automaticAttemptedAt) return null;
    apply(changes);
    return booking;
  });
  const send = t.mock.method(axios, 'post', async () => ({ data: { status: 'success', request_id: 'fixture-message-id' } }));
  return { booking, send, writes };
}

test('both admin send methods share the template sender and preserve payment records', async t => {
  for (const paymentMethod of ['razorpay', 'bank_transfer']) {
    await t.test(paymentMethod, async t => {
      const { booking, send, writes } = setup(t, { paymentMethod });
      await notifyBookingPaymentDetails(booking.id);
      assert.equal(send.mock.callCount(), 1);
      const template = send.mock.calls[0].arguments[1].payload.template;
      assert.equal(template.name, 'ancient_trails_payment_details');
      const recipient = template.to_and_components[0];
      assert.equal(recipient.components.body_1.value, 'Test Customer');
      assert.equal(recipient.components.body_2.value, 'AT-FIXTURE');
      assert.deepEqual(recipient.to, ['919000000000']);
      assert.match(recipient.components.body_3.value, /2,500/);
      assert.equal(booking.paymentDetailsWhatsapp.status, 'sent');
      assert.equal(booking.paymentDetailsWhatsapp.messageId, 'fixture-message-id');
      assert.ok(booking.paymentDetailsWhatsapp.sentAt);
      assert.equal(booking.amountPaid, 0);
      assert.equal(booking.paymentStatus, 'pending');
      assert.equal(booking.bookingStatus, 'payment_pending');
      assert.ok(writes.every(write => Object.keys(write.$set || {}).every(field => field.startsWith('paymentDetailsWhatsapp.'))));
    });
  }
});

test('Cash and Cheque never send this template, including explicit resend requests', async t => {
  for (const paymentMethod of ['cash', 'cheque']) {
    await t.test(paymentMethod, async t => {
      const { booking, send } = setup(t, { paymentMethod });
      await notifyBookingPaymentDetails(booking.id);
      await assert.rejects(notifyBookingPaymentDetails(booking.id, true), /only available/);
      assert.equal(send.mock.callCount(), 0);
    });
  }
});

test('marketing opt-in never substitutes for explicit transactional consent', async t => {
  const { booking, send } = setup(t, { whatsappTransactionalConsent: false, whatsappTransactionalConsentAt: null, whatsappMarketingConsent: true });
  await notifyBookingPaymentDetails(booking.id);
  assert.equal(send.mock.callCount(), 0);
  assert.equal(booking.paymentDetailsWhatsapp.status, 'skipped');
  assert.equal(booking.paymentDetailsWhatsapp.automaticAttemptedAt, undefined);
});

test('concurrent and repeated automatic requests send once; explicit resends send again', async t => {
  const { booking, send } = setup(t);
  await Promise.all([notifyBookingPaymentDetails(booking.id), notifyBookingPaymentDetails(booking.id)]);
  await notifyBookingPaymentDetails(booking.id);
  assert.equal(send.mock.callCount(), 1);
  await notifyBookingPaymentDetails(booking.id, true, 'full');
  assert.equal(send.mock.callCount(), 2);
  assert.match(send.mock.calls[1].arguments[1].payload.template.to_and_components[0].components.body_3.value, /10,000/);
});

test('failed and ambiguous sends retain sanitized logs and are not retried automatically', async t => {
  const { booking, send } = setup(t);
  send.mock.mockImplementation(async () => { throw Error('secret-authkey and customer provider response'); });
  await notifyBookingPaymentDetails(booking.id);
  await notifyBookingPaymentDetails(booking.id);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(booking.paymentDetailsWhatsapp.status, 'failed');
  assert.equal(booking.paymentDetailsWhatsapp.failures.length, 1);
  assert.ok(!JSON.stringify(booking.paymentDetailsWhatsapp).includes('secret-authkey'));
  assert.equal(booking.paymentStatus, 'pending');
});

test('consent has an auditable server timestamp and source, and can be revoked', () => {
  assert.equal(new Booking().whatsappTransactionalConsent, false);
  assert.equal(new Booking().whatsappTransactionalConsentAt, null);
  const optedIn = transactionalConsentUpdate(true);
  assert.ok(optedIn.whatsappTransactionalConsentAt instanceof Date);
  assert.equal(optedIn.whatsappTransactionalConsentSource, 'admin_booking_form');
  assert.equal(transactionalConsentUpdate(true, optedIn).whatsappTransactionalConsentAt, optedIn.whatsappTransactionalConsentAt);
  assert.deepEqual(transactionalConsentUpdate(false), { whatsappTransactionalConsent: false, whatsappTransactionalConsentAt: null, whatsappTransactionalConsentSource: null });
  assert.deepEqual(transactionalConsentUpdate(undefined), {});
});

test('payable amounts use the saved totals and never exceed the outstanding balance', () => {
  const saved = { grandTotal: 10000, depositAmount: 2500, amountPaid: 1000, paymentOption: 'advance' };
  assert.equal(paymentDetailsPayable(saved), 1500);
  assert.equal(paymentDetailsPayable(saved, 'full'), 9000);
  assert.equal(paymentDetailsPayable({ ...saved, amountPaid: 10000 }), 0);
});
