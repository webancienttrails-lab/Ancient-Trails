const test = require('node:test');
const assert = require('node:assert/strict');
const { Tour } = require('../dist/models/tour.model');
const { TourDeparture } = require('../dist/models/tourDeparture.model');
const { Booking } = require('../dist/models/booking.model');
const { BookingPaymentSession } = require('../dist/models/bookingPaymentSession.model');
const { listPublicTourDepartures, listTourDepartures } = require('../dist/controllers/tour.controller');

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-05T18:29:59Z') });
  const make = (departureId, changes = {}) => new TourDeparture({
    departureId, tourId: 'LIVE-TOUR', destinationId: 'INDIA',
    departureDate: '2026-12-05T00:00:00+05:30', returnDate: '2026-12-10T00:00:00+05:30',
    status: 'scheduled', priceAdult: 35000, depositType: 'fixed', depositValue: 10000,
    seatsAvailable: 10, totalSeats: 10, childPricingRules: [], ...changes,
  });
  const rows = [make('TODAY'),
    make('FUTURE', { departureDate: '2026-12-20', returnDate: '2026-12-25' }),
    make('IN-PROGRESS', { departureDate: '2026-12-04' }),
    make('PAST', { departureDate: '2026-11-20', returnDate: '2026-11-25' }),
    make('CANCELLED', { status: 'cancelled' }), make('CLOSED', { status: 'closed' }),
    make('COMPLETED', { status: 'completed' }), make('MISSING', { departureDate: null }),
    make('BACKWARDS', { returnDate: '2026-12-01' }), make('ZERO-PRICE', { priceAdult: 0 }),
    make('BAD-DEPOSIT', { depositValue: 99999 }), make('ORPHAN', { tourId: 'MISSING-TOUR' }),
    make('SOON', { status: 'coming_soon', departureDate: null, returnDate: null }),
    make('SOON-PAST', { status: 'coming_soon', departureDate: '2026-11-20' }),
  ];
  const queries = [];
  t.mock.method(TourDeparture, 'find', filters => {
    queries.push(filters);
    // Return every record deliberately, to verify validation as well as query constraints.
    return { sort() { return this; }, limit: async () => rows };
  });
  t.mock.method(Tour, 'find', () => ({ select() { return this; },
    lean: async () => [{ tourId: 'LIVE-TOUR', durationDn: '6 Days' }] }));
  t.mock.method(Booking, 'aggregate', async () => []);
  t.mock.method(BookingPaymentSession, 'aggregate', async () => []);
  const response = () => ({ headers: {}, setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } });
  return { queries, rows, response };
}

test('public departures contain only valid backend dates for existing tours; admin retains history', async t => {
  const { queries, rows, response } = fixture(t);
  const publicResponse = response();
  await listPublicTourDepartures({ query: { tourId: 'live-tour' } }, publicResponse);
  assert.equal(publicResponse.statusCode, 200);
  assert.equal(publicResponse.headers['Cache-Control'], 'no-store');
  assert.deepEqual(publicResponse.body.data.departures.map(row => row.departureId), ['TODAY', 'FUTURE', 'SOON']);
  assert.ok(publicResponse.body.data.departures.every(row => row.validationErrors.length === 0));
  assert.equal(queries[0].tourId, 'LIVE-TOUR');
  assert.equal(queries[0].$and[0].$or[0].departureDate.$gte.toISOString(), '2026-12-04T18:30:00.000Z');
  const adminResponse = response();
  await listTourDepartures({ query: {}, baseUrl: '/api/admin/tours' }, adminResponse);
  assert.equal(adminResponse.body.data.departures.length, rows.length);
  assert.equal(queries[1].$and, undefined);
  assert.equal(adminResponse.body.data.departures.find(row => row.departureId === 'IN-PROGRESS').validationErrors.length, 0);
});

test('a departure disappears from the public API at India midnight even while the tour is in progress', async t => {
  const { response } = fixture(t);
  t.mock.timers.tick(1000);
  const res = response();
  await listPublicTourDepartures({ query: {} }, res);
  assert.deepEqual(res.body.data.departures.map(row => row.departureId), ['FUTURE', 'SOON']);
});
