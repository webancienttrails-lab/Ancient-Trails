const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { Booking } = require('../dist/models/booking.model');
const { BookingReferenceCounter } = require('../dist/models/bookingReferenceCounter.model');
const { Enquiry } = require('../dist/models/enquiry.model');
const references = require('../dist/services/enquiry-reference.service');
const enquiries = require('../dist/controllers/enquiry.controller');
const invoices = require('../dist/services/booking/invoice-number.service');
const reports = require('../dist/services/reports.service');
const { updateAdminUser } = require('../dist/controllers/user.controller');
const { User } = require('../dist/models/user.model');
const { signAuthToken } = require('../dist/utils/jwt');
const bcrypt = require('bcryptjs');

test('group, customised and normal enquiry references have independent sequences', async t => {
  const { EnquiryReferenceCounter: Counter } = require('../dist/models/enquiryReferenceCounter.model');
  const values = {};
  t.mock.method(Counter, 'findOneAndUpdate', async ({ _id }) => ({ value: values[_id] = (values[_id] || 0) + 1 }));
  assert.equal(await references.allocateEnquiryReference({ tourId: 'TOUR001' }), 'GEN0001');
  assert.equal(await references.allocateEnquiryReference({ subject: 'Customised tour enquiry - Hampi', tourName: 'Hampi' }), 'CEN0001');
  assert.equal(await references.allocateEnquiryReference(), 'EN0001');
  assert.equal(await references.allocateEnquiryReference({ subject: 'Tour enquiry - Hampi' }), 'GEN0002');
});

test('admin enquiry saves country code and reference, and validates both before any write', async t => {
  const ensure = t.mock.method(references, 'ensureEnquiryReferences', async () => {});
  t.mock.method(references, 'allocateEnquiryReference', async () => 'EN0010');
  const create = t.mock.method(Enquiry, 'create', async payload => new Enquiry(payload));
  const body = { name: 'Full Name', email: 'fixture@example.test', phone: '7700900123', countryCode: '+44', subject: 'Travel', source: 'Referral', status: 'New', referredBy: ' Existing Client ' };
  const res = { status() { return this; }, json(value) { this.body = value; } };
  await enquiries.createEnquiry({ body }, res);
  assert.equal(res.body.data.enquiry.phone, '+447700900123');
  assert.equal(res.body.data.enquiry.countryCode, '+44'); assert.equal(res.body.data.enquiry.referredBy, 'Existing Client');
  for (const change of [{ referredBy: '' }, { countryCode: '+000' }, { phone: '+919000000000' }]) await assert.rejects(enquiries.createEnquiry({ body: { ...body, ...change } }, res), error => error.statusCode === 400);
  assert.equal(create.mock.callCount(), 1); assert.equal(ensure.mock.callCount(), 1);
});

test('calendar month reporting uses IST boundaries, leap years and a full prior calendar month', () => {
  const period = reports.getReportMonthPeriod('2028-02');
  assert.equal(period.start.toISOString(), '2028-01-31T18:30:00.000Z');
  assert.equal(period.end.toISOString(), '2028-02-29T18:30:00.000Z');
  assert.equal(period.previousStart.toISOString(), '2027-12-31T18:30:00.000Z');
  for (const month of ['2026-00', '2026-13', '26-12', '2026-12-01']) assert.throws(() => reports.getReportMonthPeriod(month));
  const booking = createdAt => ({ tourId: 'TOUR1', createdAt, bookingStatus: 'confirmed', paymentStatus: 'paid', amountPaid: 100, totalGuest: 1 });
  const report = reports.buildAdminReport({ days: 30, month: '2028-02', bookings: [booking(period.start), booking(new Date(period.start - 1)), booking(period.end)], tours: [], enquiries: [], departures: [] });
  assert.equal(report.metrics.revenue.value, 100); assert.equal(report.metrics.revenue.previous, 100);
  assert.equal(report.trend[0].start, period.start.toISOString()); assert.equal(report.trend.at(-1).end, period.end.toISOString());
});

function bookingFixture() {
  return new Booking({ bookingReference: 'AT-D-FIXTURE', tourId: 'TOURTEST', bookingStatus: 'confirmed', paymentStatus: 'paid', subtotal: 1000, grandTotal: 1050, amountPaid: 1050,
    totalGuest: 1, adultCount: 1, childCount: 0, childDetails: [], travellers: [],
    guestDetails: [{ title: 'Ms', firstName: 'Test', lastName: 'Traveller', countryCode: '+91', mobileNumber: '9000000000', email: 'fixture@example.test', dateOfBirth: new Date('1990-01-01'), gender: 'Female', address: 'Test city' }],
    accommodationDetails: { singleOccupancyOneRoom: 1, singleOccupancyTwoRooms: 0, doubleOccupancy: 0, twinOccupancy: 0, tripleOccupancy: 0 } });
}

test('new invoice sequence is atomic, transactional and independent of booking IDs', async t => {
  let value = 0; const session = { fixture: true };
  t.mock.method(BookingReferenceCounter, 'findOneAndUpdate', async (filter, _, options) => { assert.equal(filter._id, 'invoice'); assert.equal(options.session, session); return { value: ++value }; });
  const numbers = await Promise.all(Array.from({ length: 30 }, () => invoices.allocateInvoiceNumber(session)));
  assert.equal(numbers[0], 'AT-INV-000001'); assert.equal(numbers[29], 'AT-INV-000030'); assert.equal(new Set(numbers).size, 30);
});

test('actual saves assign a new invoice once, keep it immutable, and preserve historical invoice numbers', async t => {
  let value = 0;
  t.mock.method(BookingReferenceCounter, 'findOneAndUpdate', async () => ({ value: ++value }));
  t.mock.method(Booking, 'exists', async () => null);
  t.mock.method(Booking.collection, 'insertOne', async () => ({ acknowledged: true }));
  t.mock.method(Booking.collection, 'updateOne', async () => ({ acknowledged: true, matchedCount: 1 }));
  const booking = bookingFixture(); await booking.save();
  assert.equal(booking.invoiceNumber, 'AT-INV-000001');
  booking.invoiceNumber = 'MANUAL'; assert.equal(booking.invoiceNumber, 'AT-INV-000001');
  booking.invoiceOverrides = { invoiceNumber: 'IGNORED' }; await booking.save(); assert.equal(value, 1);
  const old = Booking.hydrate({ ...bookingFixture().toObject(), _id: new mongoose.Types.ObjectId(), createdAt: new Date('2024-12-01'), updatedAt: new Date('2024-12-02'), invoiceOverrides: { invoiceNumber: 'ISSUED-2024-77' } });
  await old.save(); assert.equal(old.invoiceNumber, undefined); assert.equal(invoices.getBookingInvoiceNumber(old), 'ISSUED-2024-77'); assert.equal(value, 1);
});

test('new invoice numbers cannot reuse a manually issued historical number', async t => {
  let value = 0;
  t.mock.method(BookingReferenceCounter, 'findOneAndUpdate', async () => ({ value: ++value }));
  assert.equal(await invoices.allocateInvoiceNumber(undefined, async number => number === 'AT-INV-000001'), 'AT-INV-000002');
});

test('admin password updates accept eight characters, reject seven and retain hashing and permissions', async t => {
  const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = 'admin-password-fixture';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const actor = new User({ roles: ['super_admin'], status: 'active' });
  const target = new User({ roles: ['admin'], status: 'active' });
  t.mock.method(User, 'findById', async id => String(id) === actor.id ? actor : target);
  t.mock.method(target, 'save', async () => target);
  const request = password => ({ headers: { authorization: 'Bearer ' + signAuthToken(actor) }, params: { id: target.id }, body: { password } });
  await assert.rejects(updateAdminUser(request('1234567'), {}), error => error.statusCode === 400);
  await updateAdminUser(request('12345678'), { json() {} }); assert.equal(await bcrypt.compare('12345678', target.passwordHash), true);
});
