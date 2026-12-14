const test = require('node:test');
const assert = require('node:assert/strict');
const { Booking } = require('../src/models/booking.model.ts');
const alerts = require('../src/services/booking/offline-booking-alert.service.ts');

test('T&C-only bookings cannot be claimed for either offline alert channel', async t => {
  const claims = [];
  t.mock.method(Booking, 'findOneAndUpdate', async filter => {
    claims.push(filter);
    assert.deepEqual(filter['bookingReview.enabled'], { $ne: true });
    return null; // A review-enabled booking does not match the MongoDB filter.
  });
  await alerts.notifyOfflineBookingAdmins('review-only-booking');
  assert.equal(claims.length, 2);
});

test('offline retry scanning excludes review-enabled bookings at the database boundary', async t => {
  let filter;
  t.mock.method(Booking, 'find', value => {
    filter = value;
    return { select() { return this; }, limit: async () => [] };
  });
  await alerts.retryOfflineBookingAlerts();
  assert.deepEqual(filter['bookingReview.enabled'], { $ne: true });
  assert.equal(filter.paymentMode, 'offline');
  assert.equal(filter.paymentStatus, 'pending');
});
