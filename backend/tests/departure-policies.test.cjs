const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDepartureOffer } = require('../dist/services/departure/departure-offer.validation');
const { validateDepartureForBooking } = require('../dist/services/departure/departure.validation');
const { CustomiseTour, CustomiseTourDeparture } = require('../dist/models/customiseTour.model');
const { Destination } = require('../dist/models/destination.model');
const { createTourDeparture } = require('../dist/controllers/tour.controller');

const now = new Date('2099-12-04T12:00:00+05:30');
const departure = { departureId: 'FIXTURE-DEP', tourId: 'FIXTURE-TOUR', destinationId: 'INDIA',
  departureDate: '2099-12-22', returnDate: '2099-12-25', bookingDeadline: '2099-11-15',
  totalSeats: 0, seatsAvailable: 0, priceAdult: 40000, priceExtraBed: 30000,
  priceChildWithoutExtraBed: 20000, singleOccupancy: 45000, depositType: 'fixed',
  depositValue: 20000, depositAppliesTo: 'per_person', balanceDueDaysBefore: 10,
  childPricingRules: [], earlyBirdOffer: null, status: 'scheduled' };
const customPolicy = { enforceSeatLimit: false, enforceBookingDeadline: false };

test('customised booking ignores cutoffs and seat quotas; regular bookings still enforce both', () => {
  assert.equal(validateDepartureForBooking(departure, 5, now, '', true, customPolicy).isValid, true);
  const regular = validateDepartureForBooking(departure, 5, now, '', true);
  assert.ok(regular.errors.includes('Bookings are closed because the booking deadline has passed.'));
  assert.ok(regular.errors.includes('Requested travellers exceed available seats.'));
});

test('customised bookings continue to reject closed, cancelled, completed, coming-soon and past trips', () => {
  for (const status of ['closed', 'cancelled', 'completed', 'coming_soon']) {
    assert.equal(validateDepartureForBooking({ ...departure, status }, 1, now, '', true, customPolicy).isValid, false);
  }
  assert.equal(validateDepartureForBooking({ ...departure, departureDate: '2099-11-01', returnDate: '2099-11-05' }, 1, now, '', true, customPolicy).isValid, false);
});

test('a trip in progress is valid in the admin list but remains unavailable for new bookings', () => {
  const inProgress = { ...departure, departureDate: '2099-11-16', returnDate: '2099-12-16' };
  assert.deepEqual(validateDepartureOffer(inProgress, '', now, true), []);
  assert.ok(validateDepartureOffer(inProgress, '', now).some(issue => issue.path === 'departureDate'));
  assert.equal(validateDepartureForBooking(inProgress, 1, now, '', true, customPolicy).isValid, false);
  assert.ok(validateDepartureOffer({ ...inProgress, returnDate: '2099-11-20' }, '', now, true).length > 0);
});

test('real date, price and deposit errors still appear for in-progress records', () => {
  const bad = { ...departure, departureDate: '2099-11-16', returnDate: '2099-12-16', depositValue: 50000 };
  assert.ok(validateDepartureOffer(bad, '', now, true).some(issue => issue.path === 'depositValue'));
  assert.ok(validateDepartureOffer({ ...departure, returnDate: '2099-12-21' }, '', now, true).some(issue => issue.path === 'returnDate'));
});

test('regular cutoffs stay open through their India calendar day across UTC midnight', () => {
  const regular = { ...departure, seatsAvailable: 5, bookingDeadline: '2099-12-22T00:00:00+05:30', departureDate: '2099-12-24' };
  assert.equal(validateDepartureForBooking(regular, 1, new Date('2099-12-21T20:00:00Z')).isValid, true);
  assert.equal(validateDepartureForBooking(regular, 1, new Date('2099-12-22T18:29:59Z')).isValid, true);
  assert.equal(validateDepartureForBooking(regular, 1, new Date('2099-12-22T18:30:00Z')).isValid, false);
});

test('customised departures can be created without seat fields; existing saved records are not backfilled', async t => {
  t.mock.method(CustomiseTour, 'findOne', async () => ({ tourId: departure.tourId, destinationId: 'INDIA', destinationIds: ['INDIA'], durationDn: '4D/3N' }));
  t.mock.method(Destination, 'find', () => ({ select() { return this; }, lean: async () => [{ destinationId: 'INDIA' }] }));
  t.mock.method(CustomiseTourDeparture, 'create', async payload => {
    assert.equal(payload.totalSeats, 0);
    assert.equal(payload.seatsAvailable, 0);
    return new CustomiseTourDeparture(payload);
  });
  const { seatsAvailable, totalSeats, ...seatless } = departure;
  const res = { status() { return this; }, json(body) { this.body = body; } };
  await createTourDeparture({ baseUrl: '/api/admin/tours/customise', body: seatless }, res).catch(error => {
    error.message += ': ' + JSON.stringify(error.details);
    throw error;
  });
  assert.equal(res.body.success, true);
});
