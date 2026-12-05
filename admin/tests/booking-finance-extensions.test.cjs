const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file, imports = {}, globals = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, require: name => imports[name] || require(name), URL, ...globals });
  return module.exports;
}
const lib = load('lib/bookings.ts', { '@/lib/api': {}, '@/lib/admin-auth': {} });
const fields = load('components/booking-invoice-field.tsx');

test('group and regular guest lists use one canonical roster without duplicating guest and traveller arrays', () => {
  for (const sourceEnquiryCategory of ['normal', 'group']) {
    const booking = { sourceEnquiryCategory, totalGuest: 3, adultCount: 2, travellers: [
      { id: 'adult-1', type: 'adult', firstName: 'Lead' }, { id: 'adult-2', type: 'adult', firstName: 'Second' },
      { id: 'child-1', type: 'child', firstName: 'Child' },
    ], guestDetails: [{ firstName: 'Lead', mobileNumber: '9000000000', address: 'Pune' }, { firstName: 'Second' }], cancelledTravellerIds: ['adult-2'] };
    const guests = lib.getBookingGuests(booking);
    assert.equal(guests.length, 3); assert.equal(new Set(guests.map(item => item.id)).size, 3);
    assert.equal(guests[0].mobileNumber, '9000000000'); assert.equal(guests[1].status, 'cancelled');
    assert.equal(guests[2].type, 'child'); assert.equal(booking.guestDetails.length, 2);
  }
  assert.equal(lib.getBookingGuests({ totalGuest: 2, adultCount: 2, guestDetails: [{ firstName: 'Legacy lead' }] }).length, 2);
});

function invoiceSheet() {
  const file = fs.readFileSync(path.join(__dirname, '../app/bookings/invoice/page.tsx'), 'utf8');
  const ast = ts.createSourceFile('invoice.tsx', file, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const code = ast.statements.filter(node => !ts.isImportDeclaration(node)).map(node => node.getText(ast)).join('\n');
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(code + '\nexports.InvoiceSheet=InvoiceSheet;', { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { module, exports: module.exports, require, Intl, Date,
    InvoiceText: fields.BookingInvoiceText, SiteLogo: () => null, AirfareDisclosure: () => null,
    cn: (...parts) => parts.filter(Boolean).join(' '), formatBookingPaymentMethod: () => 'Cash' });
  return module.exports.InvoiceSheet;
}

test('invoice preview/PDF source shows discount and client GST/place of supply, without Excluding TCS', () => {
  const booking = { id: 'fixture', tourId: 'TOUR', totalGuest: 2, adultCount: 2, childCount: 0,
    guestDetails: [{ firstName: 'Lead', lastName: 'Traveller' }], accommodationDetails: {},
    subtotal: 90000, gstPercentage: 5, gstAmount: 4500, packageTotal: 94500, tcsApplicable: true, tcsPercentage: 2,
    tcsAmount: 1890, grandTotal: 96390, amountPaid: 20000, paymentStatus: 'paid', paymentCurrency: 'INR',
    invoiceDiscount: { type: 'percentage', value: 10, amount: 10000, originalSubtotal: 100000 },
    invoiceBilling: { companyName: 'Client Company', gstin: '', billingAddress: 'Bengaluru', state: 'Karnataka', stateCode: '29', placeOfSupply: 'Karnataka (29)', gstTreatment: 'inter_state' } };
  const Sheet = invoiceSheet();
  const html = renderToStaticMarkup(React.createElement(Sheet, { booking, destinationLabel: 'India' }));
  assert.match(html, /Discount \(10%\)/); assert.match(html, /IGST \(5%\)/);
  assert.match(html, /Client Company/); assert.match(html, /Karnataka \(29\)/);
  assert.equal(/excluding\s+tcs/i.test(html), false);
  assert.match(html, /PART PAID/);
  const legacy = renderToStaticMarkup(React.createElement(Sheet, { booking: { ...booking, invoiceBilling: undefined, invoiceDiscount: undefined }, destinationLabel: 'India' }));
  assert.equal(legacy.includes('Client Company'), false); assert.equal(legacy.includes('Place of supply'), false);
});

test('calculated invoice amounts cannot be manually edited and obsolete TCS captions are removed from saved text', () => {
  const render = (field, value, editing) => renderToStaticMarkup(React.createElement(fields.BookingInvoiceEditorContext.Provider,
    { value: { values: { [field]: value }, editing, disabled: false, onChange() {} } },
    React.createElement(fields.BookingInvoiceText, { field }, 'Calculated 100')));
  assert.match(render('grandTotal', 'Incorrect 1', true), /Calculated 100/);
  assert.equal(render('grandTotal', 'Incorrect 1', true).includes('textarea'), false);
  assert.equal(render('value.Tour', 'Edited tour description', true).includes('textarea'), true);
  assert.equal(render('label.Package', 'Package Total (Excluding TCS)', false).includes('Excluding'), false);
});

function allNodes(node) {
  if (Array.isArray(node)) return node.flatMap(allNodes);
  return node && typeof node === 'object' ? [node, ...allNodes(node.props?.children)] : [];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  return typeof node === 'string' || typeof node === 'number' ? String(node) : node && typeof node === 'object' ? text(node.props?.children) : '';
}

test('travel dialog keeps multiple hotel and train rows in one draft and saves both arrays together', async () => {
  const state = []; let cursor = 0, saved;
  const react = { ...React, useState(initial) {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], update => { state[index] = typeof update === 'function' ? update(state[index]) : update; }];
  } };
  const ui = Object.fromEntries(['Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter'].map(name => [name, name]));
  const { BookingTravelDetailsDialog } = load('components/booking-travel-details-dialog.tsx', {
    react, '@/components/ui/button': { Button: 'button' }, '@/components/ui/dialog': ui,
    '@/components/ui/toast': { useToast: () => ({ success() {}, error(...args) { assert.fail(args.join(' ')); } }) },
    '@/lib/bookings': { updateAdminBookingTravelDetails: async (_, payload) => { saved = payload; return { data: { booking: {} } }; } },
  }, { window: { confirm: () => true } });
  const props = { kind: 'hotel', booking: { id: 'fixture', totalGuest: 2, hotelDetails: [{ destination: 'Pune', hotel: 'Hotel A', category: '4 star', nights: 1 }], flightDetails: [] }, onClose() {}, onSaved() {} };
  const render = () => { cursor = 0; return BookingTravelDetailsDialog(props); };
  const click = label => allNodes(render()).find(node => node.type === 'button' && text(node) === label).props.onClick();
  click('Add hotel');
  let inputs = allNodes(render()).filter(node => node.type === 'input');
  ['Mumbai', 'Hotel B', '5 star', '2'].forEach((value, index) => inputs[index + 4].props.onChange({ target: { value } }));
  click('Flight / Train (0)'); click('Add flight / train');
  allNodes(render()).find(node => node.type === 'select').props.onChange({ target: { value: 'train' } });
  inputs = allNodes(render()).filter(node => node.type === 'input');
  ['Pune', 'Mumbai', 'Express 12345', '2', '2099-12-22T09:30'].forEach((value, index) => inputs[index].props.onChange({ target: { value } }));
  await allNodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(saved.hotelDetails.length, 2); assert.equal(saved.flightDetails.length, 1);
  assert.equal(saved.hotelDetails[1].hotel, 'Hotel B'); assert.equal(saved.flightDetails[0].transportType, 'train');
});
