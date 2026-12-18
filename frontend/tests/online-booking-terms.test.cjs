const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.createSourceFile('tour.tsx', fs.readFileSync(path.join(__dirname, '../app/tours/[tourId]/_components/single-tour-page.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'handleBookSeat') handler = node;
  ts.forEachChild(node, visit);
}
visit(source);
const compiled = ts.transpileModule(handler.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

for (const method of ['gateway', 'offline', 'bank']) {
  for (const accepted of [false, true]) {
    test(`${method} submission records explicit terms acceptance only after the checkbox is accepted (${accepted})`, async () => {
      const requests = [], feedback = [];
      const submit = async payload => { requests.push(payload); return { data: { booking: { id: 'fixture' } }, message: 'Saved' }; };
      const noop = () => {};
      const context = vm.createContext({
        selectedPaymentOption: 'advance', bookingSubmissionRef: { current: false }, offlineRequestKey: '', bookingCompletionKey: 'fixture-key',
        canBookSeat: true, hasAcceptedBookingTerms: accepted, selectedAccommodationOption: {}, selectedDeparture: {}, checkoutStatus: 'idle',
        handleIncompleteBooking: noop, setPaymentFeedback: message => feedback.push(message), setIsPaymentChoiceOpen: noop,
        retryPaymentOptionRef: {}, setPaymentRetryMessage: noop, setCheckoutStatus: noop,
        pendingPaymentCancellationRef: { current: Promise.resolve() }, completeTravellerDetailForms: {},
        syncLeadTravellerProfileFromBooking: async () => {}, detail: { tour: {} }, travellerCounts: {},
        createBookingPayload: () => ({ tourId: 'fixture-tour' }), createInitialBankTransfer: submit, createOfflineBooking: submit,
        createBookingPaymentOrder: submit, setOfflineRequestKey: noop, paymentRequestRef: { current: null }, paymentOrderRef: {},
        openRazorpayCheckout: async () => {}, crypto: { randomUUID: () => 'fixture-key' }, router: { push: noop },
      });
      vm.runInContext(compiled, context);
      await context.handleBookSeat('advance', method === 'offline', method === 'bank');
      assert.equal(requests.length, accepted ? 1 : 0);
      if (accepted) assert.equal(requests[0].termsAccepted, true);
      else assert.match(feedback.join(' '), /accept the terms/);
    });
  }
}
