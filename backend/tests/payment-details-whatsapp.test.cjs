const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { sendBookingPaymentDetailsWhatsapp } = require('../src/services/msg91-whatsapp.service.ts');

const payload = {
  recipientNumber: '919000000000', customerName: 'Fixture Traveller', bookingId: 'AT-FIXTURE-001',
  payableAmount: 'INR 2,500.00', consent: true, crqId: 'fixture-payment-details',
};

test('payment details uses the approved utility template and three current-booking variables', async t => {
  const previous = process.env.MSG91_AUTH_KEY;
  process.env.MSG91_AUTH_KEY = 'fixture-secret';
  t.after(() => previous === undefined ? delete process.env.MSG91_AUTH_KEY : process.env.MSG91_AUTH_KEY = previous);
  const post = t.mock.method(axios, 'post', async () => ({ data: { status: 'success', request_id: 'fixture-message-id' } }));
  const result = await sendBookingPaymentDetailsWhatsapp(payload);
  assert.equal(result.requestId, 'fixture-message-id');
  const [url, body, options] = post.mock.calls[0].arguments;
  assert.match(url, /whatsapp-outbound-message\/bulk\/$/);
  assert.equal(body.payload.template.name, 'ancient_trails_payment_details');
  const recipient = body.payload.template.to_and_components[0];
  assert.deepEqual(recipient.to, [payload.recipientNumber]);
  assert.equal(recipient.CRQID, payload.crqId);
  assert.deepEqual(recipient.components, {
    body_1: { type: 'text', value: payload.customerName },
    body_2: { type: 'text', value: payload.bookingId },
    body_3: { type: 'text', value: payload.payableAmount },
  });
  assert.equal(options.headers.authkey, 'fixture-secret');
  assert.ok(!JSON.stringify(result).includes('fixture-secret'));
});

test('missing or declined consent and invalid phone numbers never reach MSG91', t => {
  const post = t.mock.method(axios, 'post', async () => { throw Error('Should not send'); });
  for (const consent of [false, undefined]) {
    assert.throws(() => sendBookingPaymentDetailsWhatsapp({ ...payload, consent }), /consent is required/);
  }
  assert.throws(() => sendBookingPaymentDetailsWhatsapp({ ...payload, recipientNumber: '+91 invalid' }), /valid customer WhatsApp number/);
  assert.equal(post.mock.callCount(), 0);
});

test('provider rejection is propagated to the existing notification failure handling', async t => {
  const previous = process.env.MSG91_AUTH_KEY;
  process.env.MSG91_AUTH_KEY = 'fixture-secret';
  t.after(() => previous === undefined ? delete process.env.MSG91_AUTH_KEY : process.env.MSG91_AUTH_KEY = previous);
  t.mock.method(axios, 'post', async () => ({ data: { status: 'error', message: 'Template unavailable' } }));
  await assert.rejects(sendBookingPaymentDetailsWhatsapp(payload), /Template unavailable/);
});
