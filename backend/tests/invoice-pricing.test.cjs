const test = require('node:test');
const assert = require('node:assert/strict');
const { Booking } = require('../dist/models/booking.model');
const { BookingPaymentSession } = require('../dist/models/bookingPaymentSession.model');
const bookingController = require('../dist/controllers/booking.controller');
const { calculateInvoiceDiscountTotals } = require('../dist/services/booking/booking.pricing');
const invoice = require('../dist/controllers/bookingInvoice.controller');

const money = { originalSubtotal: 100000, type: 'percentage', value: 10, gstPercentage: 5,
  tcsApplicable: true, tcsPercentage: 2, airFlightCharges: 5000, amountPaid: 20000 };
const fixture = () => new Booking({ tourId: 'FIXTURE', totalGuest: 2, adultCount: 2, childCount: 0,
  guestDetails: [], travellers: [], childDetails: [], accommodationDetails: {},
  subtotal: 100000, gstPercentage: 5, gstAmount: 5000, packageTotal: 105000, tcsApplicable: true, tcsPercentage: 2,
  tcsAmount: 2100, grandTotal: 112100, airFlightCharges: 5000, amountPaid: 20000, balanceAmount: 92100,
  paymentStatus: 'paid', bookingStatus: 'confirmed' });

test('fixed and percentage discounts reduce taxable value, GST, TCS and future balance without changing airfare', () => {
  const result = calculateInvoiceDiscountTotals(money);
  assert.deepEqual(result, { discountAmount: 10000, subtotal: 90000, gstAmount: 4500,
    packageTotal: 94500, tcsAmount: 1890, grandTotal: 101390, balanceAmount: 81390, refundDue: 0 });
  assert.deepEqual(calculateInvoiceDiscountTotals({ ...money, type: 'fixed', value: 10000 }), result);
  assert.equal(calculateInvoiceDiscountTotals({ ...money, airfareIncludedInTotal: true }).grandTotal, 96390);
  assert.equal(calculateInvoiceDiscountTotals({ ...money, tcsExemptionVerified: true }).tcsAmount, 0);
});

test('invalid discounts cannot produce negative or nonfinite invoices', () => {
  for (const input of [{ value: -1 }, { value: 101 }, { type: 'fixed', value: 100001 }, { value: NaN }, { value: Infinity }]) {
    assert.throws(() => calculateInvoiceDiscountTotals({ ...money, ...input }));
  }
  const free = calculateInvoiceDiscountTotals({ ...money, value: 100, airFlightCharges: 0 });
  assert.equal(free.grandTotal, 0);
  assert.equal(free.refundDue, 20000, 'Overpayments are surfaced without initiating a refund');
});

test('GSTIN checksum, state matching and place of supply are validated', () => {
  assert.equal(invoice.isValidGstin('27AAPFU0939F1ZV'), true);
  assert.equal(invoice.isValidGstin('27AAPFU0939F1ZX'), false);
  const bill = { companyName: 'Fixture Company', gstin: '27AAPFU0939F1ZV', billingAddress: 'Pune', state: 'Maharashtra', stateCode: '27' };
  assert.equal(invoice.normalizeInvoiceBilling(bill).gstTreatment, 'intra_state');
  assert.equal(invoice.normalizeInvoiceBilling({ ...bill, gstin: '', billingAddress: 'Bengaluru', state: 'Karnataka', stateCode: '29' }).gstTreatment, 'inter_state');
  assert.throws(() => invoice.normalizeInvoiceBilling({ ...bill, stateCode: '29' }), /match/);
  assert.throws(() => invoice.normalizeInvoiceBilling({ ...bill, billingAddress: '' }), /address/);
  assert.equal(invoice.normalizeInvoiceBilling({ companyName: '', gstin: '', billingAddress: '', state: '', stateCode: '' }), undefined);
});

test('editing a discount reuses its original base rather than compounding it', () => {
  const booking = fixture();
  const first = invoice.prepareInvoiceChanges(booking, { invoiceOverrides: {}, discount: { type: 'percentage', value: 10 } });
  Object.assign(booking, first.amounts, { invoiceDiscount: first.invoiceDiscount });
  const next = invoice.prepareInvoiceChanges(booking, { invoiceOverrides: { grandTotal: '₹1', 'value.GST__5__': '₹0' }, discount: { type: 'fixed', value: 5000 } });
  assert.equal(next.amounts.subtotal, 95000);
  assert.equal(next.invoiceDiscount.originalSubtotal, 100000);
  assert.deepEqual(next.invoiceOverrides, { invoiceNumber: require('../dist/services/booking/invoice-number.service').getBookingInvoiceNumber(booking) });
});

test('invoice preview performs no writes; saving updates amounts but preserves captured payments', async t => {
  const booking = fixture();
  let writes = 0;
  t.mock.method(Booking, 'findOne', async () => booking);
  t.mock.method(booking, 'save', async () => { writes++; return booking; });
  t.mock.method(bookingController, 'withBookingCollectionLock', async (_, action) => action());
  t.mock.method(bookingController, 'assertNoOpenAirfareCollection', async () => {});
  t.mock.method(BookingPaymentSession, 'exists', async () => false);
  const req = { params: { id: booking.id }, body: { invoiceOverrides: {}, discount: { type: 'percentage', value: 10 } } };
  const response = () => ({ json(body) { this.body = body; } });
  const preview = response();
  await invoice.previewBookingInvoice(req, preview);
  assert.equal(writes, 0); assert.equal(booking.grandTotal, 112100);
  assert.equal(preview.body.data.booking.grandTotal, 101390);
  const saved = response(); await invoice.updateBookingInvoice(req, saved);
  assert.equal(writes, 1); assert.equal(booking.grandTotal, 101390);
  assert.equal(booking.amountPaid, 20000); assert.equal(booking.balanceAmount, 81390);
  assert.equal(booking.invoiceHistory.length, 1);
  assert.equal(saved.body.data.booking.grandTotal, 101390);
});

test('active payment collections block repricing before any amounts or payments are changed', async t => {
  const booking = fixture();
  t.mock.method(Booking, 'findOne', async () => booking);
  t.mock.method(bookingController, 'withBookingCollectionLock', async (_, action) => action());
  t.mock.method(bookingController, 'assertNoOpenAirfareCollection', async () => { throw Error('Active payment collection'); });
  await assert.rejects(invoice.updateBookingInvoice({ params: { id: booking.id }, body: { invoiceOverrides: {}, discount: { type: 'fixed', value: 5000 } } }, {}), /Active payment/);
  assert.equal(booking.subtotal, 100000); assert.equal(booking.grandTotal, 112100);
});

test('billing-only changes do not recalculate historical totals or payment amounts', async t => {
  const booking = fixture(); booking.gstAmount = 4999; booking.grandTotal = 112099;
  t.mock.method(Booking, 'findOne', async () => booking);
  t.mock.method(booking, 'save', async () => booking);
  t.mock.method(bookingController, 'withBookingCollectionLock', async (_, action) => action());
  t.mock.method(bookingController, 'assertNoOpenAirfareCollection', async () => assert.fail('No repricing required'));
  await invoice.updateBookingInvoice({ params: { id: booking.id }, body: { invoiceOverrides: {}, billing: { companyName: 'Company' } } }, { json() {} });
  assert.equal(booking.gstAmount, 4999); assert.equal(booking.grandTotal, 112099); assert.equal(booking.amountPaid, 20000);
});
