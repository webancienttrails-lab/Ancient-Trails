const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { Booking } = require('../dist/models/booking.model');
const { Tour } = require('../dist/models/tour.model');
const { TourDeparture } = require('../dist/models/tourDeparture.model');
const { Destination } = require('../dist/models/destination.model');
const { User } = require('../dist/models/user.model');
const { BookingVoucher, BookingVoucherRevision } = require('../dist/models/bookingVoucher.model');
const controller = require('../dist/controllers/bookingVoucher.controller');
const jwt = require('../dist/utils/jwt');
const { requireAdmin } = require('../dist/middleware/adminAuth');
const { HttpError } = require('../dist/utils/httpError');
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const ownerId = '000000000000000000000001';
const adminId = '000000000000000000000002';

function setup(t) {
  const booking = new Booking({ _id: '000000000000000000000003', userId: ownerId,
    bookingReference: 'ATB-UNCHANGED-001', tourId: 'HERITAGE', departureId: 'HERITAGE-DEP',
    paymentStatus: 'paid', bookingStatus: 'confirmed', totalGuest: 1, adultCount: 1,
    grandTotal: 50000, subtotal: 47619, gstPercentage: 5, gstAmount: 2381,
    amountPaid: 50000, balanceAmount: 0, guestDetails: [{ firstName: 'Owner', lastName: 'Traveller', email: 'owner@example.test' }], travellers: [],
    hotelDetails: [{ destination: 'Hampi', hotel: 'Saved Hotel', category: 'Deluxe', nights: 5 }],
    createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01'),
  });
  const tour = new Tour({ tourId: 'HERITAGE', tourName: 'Hampi', durationDn: '6D/5N',
    destinationId: 'HAMPI', destinationIds: ['HAMPI'], inclusions: ['Guided visits'], exclusions: ['Flights'],
    accommodationDetails: ['Tour hotel'], flightDetails: ['Tour flight'] });
  const departure = new TourDeparture({ departureId: 'HERITAGE-DEP', tourId: 'HERITAGE',
    destinationId: 'HAMPI', departureDate: '2026-12-13', returnDate: '2026-12-18' });
  const destination = new Destination({ destinationId: 'HAMPI', destinationName: 'Hampi', state: 'Karnataka', countryRegion: 'India' });
  let current = null;
  let history = [];
  let historyFails = false;
  t.mock.method(Booking, 'findById', async id => String(id) === booking.id ? booking : null);
  t.mock.method(Tour, 'findOne', async () => tour);
  t.mock.method(TourDeparture, 'findOne', async () => departure);
  t.mock.method(Destination, 'findOne', async () => destination);
  t.mock.method(BookingVoucher, 'findOne', () => ({ session() { return this; }, lean: async () => clone(current) }));
  t.mock.method(BookingVoucherRevision, 'find', () => ({ sort() { return this; }, limit() { return this; }, select() { return this; }, lean: async () => clone(history).sort((a, b) => b.revision - a.revision) }));
  const create = t.mock.method(BookingVoucher, 'create', async ([value]) => {
    if (current) throw Object.assign(new Error('Duplicate voucher'), { code: 11000 });
    assert.equal(String(value._id), booking.id);
    current = { ...clone(value), updatedAt: new Date().toISOString() };
    return [current];
  });
  t.mock.method(BookingVoucher, 'updateOne', async (filter, update) => {
    if (!current || current.revision !== filter.revision) return { matchedCount: 0 };
    current = { ...current, ...clone(update.$set), revision: current.revision + update.$inc.revision, updatedAt: new Date().toISOString() };
    return { matchedCount: 1 };
  });
  t.mock.method(BookingVoucherRevision, 'create', async rows => {
    if (historyFails) throw new Error('History unavailable');
    for (const row of rows) {
      assert.equal(row._id, `${booking.id}:${row.revision}`);
      if (history.some(item => item._id === row._id)) throw Object.assign(new Error('Duplicate revision'), { code: 11000 });
      history.push(clone(row));
    }
    return rows;
  });
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async callback => {
      const before = clone(current), oldHistory = clone(history);
      try { return await callback(); } catch (error) { current = before; history = oldHistory; throw error; }
    }, endSession: async () => {},
  }));
  t.mock.method(jwt, 'verifyAuthToken', token => {
    if (token === 'admin-token') return { userId: adminId, roles: ['admin'] };
    if (token === 'owner-token') return { userId: ownerId, roles: ['traveller'] };
    if (token === 'other-token') return { userId: '000000000000000000000004', roles: ['traveller'] };
    throw new HttpError(401, 'Please sign in');
  });
  t.mock.method(User, 'findById', async id => ({ _id: id, status: 'active', roles: id === adminId ? ['admin'] : ['traveller'], adminTabs: ['bookings'], email: id === ownerId ? 'owner@example.test' : 'other@example.test' }));
  t.mock.method(Booking, 'findOne', async filter => {
    assert.equal(filter.paymentStatus, 'paid');
    return JSON.stringify(filter).includes('owner@example.test') && String(filter._id) === booking.id ? booking : null;
  });
  const response = () => ({ setHeader() {}, json(body) { this.body = clone(body); return this; } });
  const request = (body, token = 'admin-token') => ({ params: { id: booking.id }, body,
    headers: { authorization: `Bearer ${token}` }, method: body ? 'PATCH' : 'GET', originalUrl: `/api/admin/bookings/${booking.id}/voucher` });
  return { booking, tour, create, response, request, history: () => clone(history),
    failHistory: () => { historyFails = true; } };
}

test('voucher reads prepopulate booking/tour details without creating records or changing numbering', async t => {
  const h = setup(t), res = h.response();
  await controller.getAdminBookingVoucher(h.request(), res);
  assert.equal(res.body.data.voucher.voucherNumber, h.booking.bookingReference);
  assert.equal(res.body.data.voucher.revision, 0);
  assert.deepEqual(res.body.data.voucher.content.inclusions, ['Guided visits']);
  assert.deepEqual(res.body.data.voucher.content.exclusions, ['Flights']);
  assert.equal(res.body.data.source.booking.hotelDetails[0].hotel, 'Saved Hotel');
  assert.equal(h.create.mock.callCount(), 0);
});

test('legacy voucher references match the existing booking formatter and stay fixed after saving', async t => {
  const h = setup(t), first = h.response();
  h.booking.bookingReference = undefined;
  await controller.getAdminBookingVoucher(h.request(), first);
  const number = first.body.data.source.booking.bookingReference;
  assert.equal(first.body.data.voucher.voucherNumber, number);
  await controller.updateAdminBookingVoucher(h.request({ revision: 0, content: first.body.data.voucher.content }), h.response());
  h.booking.bookingReference = 'A-CHANGED-BOOKING-REFERENCE';
  const after = h.response();
  await controller.getAdminBookingVoucher(h.request(), after);
  assert.equal(after.body.data.voucher.voucherNumber, number);
  assert.equal(after.body.data.source.booking.bookingReference, 'A-CHANGED-BOOKING-REFERENCE');
});

test('voucher edits stay separate from bookings and tours and retain revision history without duplicates', async t => {
  const h = setup(t), first = h.response();
  const originalBooking = JSON.stringify(h.booking.toObject()), originalTour = JSON.stringify(h.tour.toObject());
  await controller.getAdminBookingVoucher(h.request(), first);
  const content = { ...first.body.data.voucher.content, inclusions: ['Private guide'], specialInstructions: 'Meet at platform 2', additionalRemarks: 'Window seat' };
  const saved = h.response();
  await controller.updateAdminBookingVoucher(h.request({ revision: 0, content }), saved);
  assert.equal(saved.body.data.voucher.revision, 1);
  assert.equal(saved.body.data.voucher.voucherNumber, h.booking.bookingReference);
  assert.equal(h.create.mock.callCount(), 1);
  assert.deepEqual(h.history().map(item => item.revision), [0, 1]);
  assert.equal(h.history()[1].changedBy, adminId);
  await controller.updateAdminBookingVoucher(h.request({ revision: 1, content }), h.response());
  assert.equal(h.history().length, 2);
  const changed = { ...content, additionalRemarks: 'Aisle seat' };
  await controller.updateAdminBookingVoucher(h.request({ revision: 1, content: changed }), h.response());
  assert.equal(h.create.mock.callCount(), 1);
  assert.equal(h.history()[2].content.additionalRemarks, 'Aisle seat');
  assert.equal(h.history()[1].content.additionalRemarks, 'Window seat');
  assert.equal(JSON.stringify(h.booking.toObject()), originalBooking);
  assert.equal(JSON.stringify(h.tour.toObject()), originalTour);
});

test('stale edits and invalid financial fields are rejected and history failures roll back the voucher', async t => {
  const h = setup(t), first = h.response();
  await controller.getAdminBookingVoucher(h.request(), first);
  const content = first.body.data.voucher.content;
  await controller.updateAdminBookingVoucher(h.request({ revision: 0, content }), h.response());
  await assert.rejects(controller.updateAdminBookingVoucher(h.request({ revision: 0, content }), h.response()), error => error.statusCode === 409);
  await assert.rejects(controller.updateAdminBookingVoucher(h.request({ revision: 1, content, grandTotal: 1 }), h.response()), error => error.statusCode === 400);
  h.failHistory();
  await assert.rejects(controller.updateAdminBookingVoucher(h.request({ revision: 1, content: { ...content, additionalRemarks: 'Must roll back' } }), h.response()), /History unavailable/);
  const current = h.response();
  await controller.getAdminBookingVoucher(h.request(), current);
  assert.equal(current.body.data.voucher.revision, 1);
  assert.equal(current.body.data.voucher.content.additionalRemarks, '');
  assert.equal(h.history().length, 1);
});

test('travellers receive saved voucher content only for their own fully paid booking and never its edit history', async t => {
  const h = setup(t), first = h.response();
  await controller.getAdminBookingVoucher(h.request(), first);
  const content = { ...first.body.data.voucher.content, inclusions: ['Voucher-only inclusion'] };
  await controller.updateAdminBookingVoucher(h.request({ revision: 0, content }), h.response());
  const mine = h.response();
  await controller.getTravellerBookingVoucher(h.request(undefined, 'owner-token'), mine);
  assert.deepEqual(mine.body.data.voucher.content.inclusions, ['Voucher-only inclusion']);
  assert.equal(Object.hasOwn(mine.body.data, 'history'), false);
  await assert.rejects(controller.getTravellerBookingVoucher(h.request(undefined, 'other-token'), h.response()), error => error.statusCode === 404);
  await assert.rejects(controller.getTravellerBookingVoucher({ params: { id: h.booking.id }, headers: {} }, h.response()), error => error.statusCode === 401);
  h.booking.amountPaid = 20000; h.booking.balanceAmount = 30000;
  await assert.rejects(controller.getTravellerBookingVoucher(h.request(undefined, 'owner-token'), h.response()), error => error.statusCode === 403);
});

test('voucher admin routes use existing booking permissions and unique booking/revision associations', async t => {
  const h = setup(t);
  const authorize = request => new Promise(resolve => { void requireAdmin(request, {}, error => resolve(error)); });
  assert.equal(await authorize(h.request()), undefined);
  assert.equal((await authorize(h.request(undefined, 'owner-token'))).statusCode, 403);
  assert.equal((await authorize({ ...h.request(), headers: {} })).statusCode, 401);
  assert.ok(BookingVoucher.schema.indexes().some(([keys, options]) => keys.bookingId === 1 && options.unique));
  assert.ok(BookingVoucherRevision.schema.indexes().some(([keys, options]) => keys.bookingId === 1 && keys.revision === 1 && options.unique));
});
