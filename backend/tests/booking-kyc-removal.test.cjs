const test = require('node:test');
const assert = require('node:assert/strict');
const { Booking } = require('../dist/models/booking.model');
const { removeTravellerBookingKycDocument } = require('../dist/controllers/booking.controller');
const { mockBookingTraveller, bookingRequest, bookingResponse } = require('./helpers/booking-access.cjs');

function setup(t, user = {}) {
  mockBookingTraveller(t, user);
  const document = id => ({ id, documentType: 'driving_license', documentLabel: 'Driving License',
    fileName: 'license.png', fileUrl: '/uploads/booking-kyc/license.png', mimeType: 'image/png', uploadedBy: 'traveller', uploadedAt: new Date() });
  const booking = new Booking({ tourId: 'TOURTEST', departureId: 'DEPTEST', totalGuest: 1,
    adultCount: 1, childCount: 0, childDetails: [], accommodationDetails: {},
    guestDetails: [{ title: 'Ms', firstName: 'Lead', lastName: 'Traveller', email: 'test@example.com', mobileNumber: '9000000000', countryCode: '+91', address: 'Test' }],
    paymentStatus: 'paid', bookingStatus: 'confirmed', grandTotal: 100, amountPaid: 100,
    travellers: [{ id: 'adult-1', type: 'adult', firstName: 'Lead', kycDocuments: [document('doc-1'), document('doc-2')] },
      { id: 'adult-2', type: 'adult', firstName: 'Other', kycDocuments: [document('doc-3')] }] });
  const lookup = t.mock.method(Booking, 'findOne', async filter => {
    assert.equal(filter._id, booking.id);
    const phones = filter['guestDetails.0.mobileNumber']?.$in;
    assert.ok(phones, 'Removal must check booking ownership');
    return phones.some(regex => regex.test('9000000000')) ? booking : null;
  });
  const save = t.mock.method(booking, 'save', async () => booking);
  return { booking, save, lookup, request: signedIn => bookingRequest(booking.id, signedIn, {
    params: { id: booking.id, travellerId: 'adult-1', documentId: 'doc-1' },
  }) };
}

test('verified booking owner removes only the selected document and receives updated booking', async t => {
  const f = setup(t), res = bookingResponse();
  await removeTravellerBookingKycDocument(f.request(true), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(f.booking.travellers[0].kycDocuments.map(item => item.id), ['doc-2']);
  assert.deepEqual(f.booking.travellers[1].kycDocuments.map(item => item.id), ['doc-3']);
  assert.equal(res.body.data.booking.travellers[0].kycDocuments.length, 1);
  assert.equal(f.save.mock.callCount(), 1);
});

test('anonymous users cannot remove documents', async t => {
  const f = setup(t);
  await assert.rejects(removeTravellerBookingKycDocument(f.request(false), bookingResponse()), e => e.statusCode === 401);
  assert.equal(f.lookup.mock.callCount(), 0);
  assert.equal(f.save.mock.callCount(), 0);
});

test('another account cannot remove a booking document', async t => {
  const f = setup(t, { mobileNumber: '919111111111' });
  await assert.rejects(removeTravellerBookingKycDocument(f.request(true), bookingResponse()), e => e.statusCode === 404);
  assert.equal(f.save.mock.callCount(), 0);
});

test('an unverified mobile number cannot remove documents', async t => {
  const f = setup(t, { isMobileVerified: false });
  await assert.rejects(removeTravellerBookingKycDocument(f.request(true), bookingResponse()), e => e.statusCode === 403);
  assert.equal(f.save.mock.callCount(), 0);
});

test('a document belonging to another traveller cannot be removed through the selected traveller', async t => {
  const f = setup(t), req = f.request(true);
  req.params.documentId = 'doc-3';
  await assert.rejects(removeTravellerBookingKycDocument(req, bookingResponse()), e => e.statusCode === 404);
  assert.equal(f.save.mock.callCount(), 0);
});
