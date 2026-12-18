const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.createSourceFile('component.tsx', fs.readFileSync(path.join(__dirname, '../components/booking-received-payment.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let declaration;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'record') declaration = node;
  ts.forEachChild(node, visit);
}
visit(source);
const code = ts.transpileModule(declaration.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

function setup(overrides = {}) {
  const requests = [], saved = [], errors = [];
  let fail = false;
  const noop = () => {};
  const context = vm.createContext({ sending: { current: false }, attempt: { current: null }, amount: '2500',
    paidAt: '2026-12-01T10:00', reference: 'UTR123456', payerName: 'Fixture', bankName: 'Bank', notes: 'Verified',
    method: 'upi', verified: true, accepted: true, outstanding: 10000, booking: { id: 'fixture-booking' },
    crypto: { randomUUID: () => 'fixture-request-key' },
    setBusy: noop, setError: message => errors.push(message), setAmount: noop, setPaidAt: noop,
    setReference: noop, setPayerName: noop, setBankName: noop, setNotes: noop, setVerified: noop,
    toast: { success: noop, error: noop }, onSaved: booking => saved.push(booking),
    recordAdminReceivedPayment: async (id, payload) => { requests.push({ id, payload }); if (fail) throw Error('Retry'); return { message: 'Recorded', data: { booking: { id, amountPaid: payload.amount } } }; },
    ...overrides,
  });
  vm.runInContext(code, context);
  return { context, requests, saved, errors, fail: value => { fail = value; } };
}

test('recording requires verification, amount, date and reference', async () => {
  for (const state of [{ verified: false }, { amount: '0' }, { amount: '10001' }, { amount: '1.25' }, { paidAt: '' }, { reference: '' }]) {
    const f = setup(state); await f.context.record();
    assert.equal(f.requests.length, 0);
    assert.ok(f.errors[0]);
  }
});

test('funds already received can be recorded while customer terms are still pending', async () => {
  const f = setup({ accepted: false });
  await f.context.record();
  assert.equal(f.requests.length, 1);
  assert.equal(f.saved[0].amountPaid, 2500);
});

test('pending terms do not disable receipt inputs through either the component or its parent', () => {
  const exports = {};
  const compiled = ts.transpileModule(source.text, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(compiled, { exports, Intl, Date, require(id) {
    if (id === 'react') return { useState: initial => [initial, () => {}], useRef: initial => ({ current: initial }) };
    if (id === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (id.includes('/ui/toast')) return { useToast: () => ({}) };
    return new Proxy({}, { get: (_, key) => key });
  } });
  const tree = exports.BookingReceivedPayment({ booking: { id: 'fixture', grandTotal: 10000, amountPaid: 0, bookingReview: { termsAccepted: false } }, onSaved() {} });
  function nodes(node) {
    if (Array.isArray(node)) return node.flatMap(nodes);
    return node && typeof node === 'object' ? [node, ...nodes(node.props?.children)] : [];
  }
  const fieldset = nodes(tree).find(node => node.type === 'fieldset');
  assert.equal(fieldset.props.disabled, false);
  const page = ts.createSourceFile('page.tsx', fs.readFileSync(path.join(__dirname, '../app/bookings/add/page.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let receipt;
  function find(node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(page) === 'BookingReceivedPayment') receipt = node;
    ts.forEachChild(node, find);
  }
  find(page);
  assert.ok(receipt);
  for (let parent = receipt.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText(page) === 'fieldset') {
      assert.ok(!parent.openingElement.attributes.properties.some(attribute => attribute.name?.text === 'disabled'));
    }
  }
});

test('the receipt request contains the full received-payment details and updates the saved booking', async () => {
  const f = setup(); await f.context.record();
  const { id, payload } = f.requests[0];
  assert.equal(id, 'fixture-booking');
  assert.equal(payload.amount, 2500);
  assert.equal(payload.method, 'upi');
  assert.equal(payload.transactionReference, 'UTR123456');
  assert.equal(payload.payerName, 'Fixture');
  assert.equal(payload.bankName, 'Bank');
  assert.equal(payload.notes, 'Verified');
  assert.equal(payload.verified, true);
  assert.equal(payload.requestKey, 'fixture-request-key');
  assert.equal(f.saved[0].amountPaid, 2500);
});

test('cash needs no bank reference and cleared cheque receipts retain the cheque number', async () => {
  const cash = setup({ method: 'cash', reference: '' });
  await cash.context.record();
  assert.equal(cash.requests[0].payload.method, 'cash');
  assert.equal(cash.requests[0].payload.transactionReference, '');
  const cheque = setup({ method: 'cheque', reference: '123456' });
  await cheque.context.record();
  assert.equal(cheque.requests[0].payload.method, 'cheque');
  assert.equal(cheque.requests[0].payload.transactionReference, '123456');
  const invalid = setup({ method: 'cheque', reference: '' });
  await invalid.context.record();
  assert.equal(invalid.requests.length, 0);
});

test('retrying an ambiguous request preserves its idempotency key and blocks parallel clicks', async () => {
  const f = setup(); f.fail(true);
  await f.context.record(); await f.context.record();
  assert.equal(f.requests[0].payload.requestKey, f.requests[1].payload.requestKey);
  f.context.sending.current = true;
  await f.context.record();
  assert.equal(f.requests.length, 2);
});
