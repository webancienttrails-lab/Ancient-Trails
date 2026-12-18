const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const source = fs.readFileSync(path.join(__dirname, "../app/bookings/add/page.tsx"), "utf8");
const parsed = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = [];
function collect(node) {
  if (ts.isFunctionDeclaration(node) && ["handlePaymentMethodChange", "handlePayNow", "handleOpenCheckout", "openSavedCheckout", "showPaymentDetailsResult", "saveBooking"].includes(node.name?.text)) functions.push(node.getText(parsed));
  ts.forEachChild(node, collect);
}
collect(parsed);
assert.equal(functions.length, 6);
const compiled = ts.transpileModule(functions.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
function setup(options = {}) {
  const calls = [], routes = [], booking = { id: "new-booking", paymentStatus: "pending", paymentDetailsWhatsapp: { status: options.bankError ? "failed" : "sent", error: options.bankError ? "Provider unavailable" : "" } };
  const form = { paymentMethod: options.selectedBooking?.paymentMode === "online" ? "razorpay" : "cash", whatsappTransactionalConsent: options.consent !== false, adultCount: "1", childCount: "0", departureId: "DEP", selectedAccommodationOptionId: "room", amountPaid: "0", paymentOption: "advance" };
  const context = {
    tourScope: options.tourScope || "master",
    sourceEnquiryCategory: options.sourceEnquiryCategory,
    mode: "add", selectedBooking: options.selectedBooking || null, checkoutPaymentOption: null, bookingId: undefined, bookingForm: form, leadVerified: options.verified !== false,
    leadVerification: { token: "otp-proof" }, paymentInProgress: { current: false }, savedPaymentBooking: { current: null },
    bookingFormRef: { current: { reportValidity: () => options.valid !== false, dataset: { adminUnsaved: "true" } } },
    updateBookingForm: (field, value) => { calls.push(["select", field, value]); form[field] = value; },
    setCheckoutPaymentOption: value => { context.checkoutPaymentOption = value; },
    updatePaymentOption: value => calls.push(["option", value]),
    setBookingForm: update => { Object.assign(form, typeof update === "function" ? update(form) : update); },
    setSelectedBooking: saved => { context.selectedBooking = saved; },
    bookingToForm: saved => ({ ...form, ...saved }),
    sendAdminBookingFinalPaymentWhatsapp: async (id, options) => { calls.push(["sendDetails", id, options]); return { data: { booking } }; },
    toWholeNumber: value => Number(value), createBookingPayload: value => ({ ...value }), setIsSaving() {},
    toast: { success() {}, error: (...args) => calls.push(["error", ...args]) },
    router: { push: route => routes.push(route), refresh() {} }, getErrorMessage: error => error.message,
    createAdminBooking: async payload => { calls.push(["create", payload]); return { data: { booking }, message: "Saved" }; },
    generateAdminBookingReviewLink: async (id, options) => { calls.push(["reviewLink", id, options]); return { data: { bookingReview: { whatsappStatus: "sent" } } }; },
    openAdminRazorpayCheckout: async saved => { calls.push(["checkout", saved]); return options.paid ? { ...saved, paymentStatus: "paid" } : null; },
    createAdminBankTransfer: async (id, payload) => { calls.push(["bank", id, payload]); if (options.bankError) throw Error("Gateway temporarily unavailable"); },
    updateAdminBooking: async () => { throw Error("New booking must not use edit API"); },
  };
  vm.createContext(context); vm.runInContext(compiled, context);
  return { calls, routes, form, context, async select(method) { context.handlePaymentMethodChange(method); await new Promise(resolve => setImmediate(resolve)); }, async pay(option) { context.handlePayNow(option); await new Promise(resolve => setImmediate(resolve)); }, async open() { await context.handleOpenCheckout(); } };
}

test("failed unpaid gateway attempts do not lock method selection; verified payments and bank collections do", () => {
  let expression;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === "providerPayment") expression = node.initializer.getText(parsed);
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  assert.ok(expression);
  for (const [selectedBooking, expected] of [
    [{ paymentProvider: "razorpay", paymentMethod: "cash", amountPaid: 0, paymentStatus: "failed" }, false],
    [{ paymentProvider: "razorpay", amountPaid: 2500, paymentStatus: "paid" }, true],
    [{ hasBankTransfer: true, amountPaid: 0 }, true],
  ]) assert.equal(vm.runInNewContext(expression, { selectedBooking, Boolean }), expected);
});

test("admin selector retains four payment methods with the requested send labels", () => {
  let options;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === "paymentMethodOptions") options = vm.runInNewContext(node.initializer.getText(parsed));
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  assert.deepEqual(Array.from(options, option => option.value), ["cash", "cheque", "bank_transfer", "razorpay"]);
  assert.deepEqual(Array.from(options, option => option.label), ["Cash", "Cheque", "Send Bank Details", "Send QR / UPI"]);
});

test("verified Razorpay bookings display the recorded payment channel without changing payment choices", () => {
  const libSource = fs.readFileSync(path.join(__dirname, "../lib/bookings.ts"), "utf8");
  const libParsed = ts.createSourceFile("bookings.ts", libSource, ts.ScriptTarget.Latest, true);
  const formatter = libParsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "formatBookingPaymentMethod");
  const label = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "getBookingPaymentMethodLabel");
  const code = ts.transpileModule(formatter.getText(libParsed).replace("export ", "") + "\n" + label.getText(parsed), {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const context = vm.createContext({});
  vm.runInContext(code, context);
  for (const [paymentMethod, expected] of [["upi", "UPI"], ["netbanking", "Netbanking"], ["card", "Card"], ["bank_transfer", "Bank Transfer"]]) {
    assert.equal(context.getBookingPaymentMethodLabel({ paymentMethod, paymentProvider: "razorpay", amountPaid: 20000 }), `Razorpay Payment (${expected})`);
  }
  assert.equal(context.getBookingPaymentMethodLabel({ paymentMethod: "neft", paymentMode: "bank_transfer", paymentProvider: "razorpay", amountPaid: 20000 }), "Razorpay Payment (Bank Transfer · NEFT)");
  assert.equal(context.getBookingPaymentMethodLabel({ paymentMethod: "razorpay", paymentProvider: "razorpay", amountPaid: 20000 }), "Razorpay Payment");
  assert.equal(context.getBookingPaymentMethodLabel({ paymentMethod: "cash", amountPaid: 20000 }), "Cash");
  assert.equal(context.getBookingPaymentMethodLabel({ paymentMethod: "cheque", amountPaid: 20000 }), "Cheque");
});

test("saved accepted booking saves the selected amount before requesting payment details", async () => {
  const saved = { id: "existing-booking", paymentOption: "advance", amountPaid: 0, bookingReview: { termsAccepted: true } };
  const f = setup({ selectedBooking: saved });
  f.context.mode = "edit"; f.context.bookingId = saved.id;
  f.context.updateAdminBooking = async (id, payload) => {
    assert.equal(id, saved.id); assert.equal(payload.paymentOption, "full");
    assert.equal(payload.sendPaymentDetails, true);
    return { data: { booking: saved }, message: "Saved" };
  };
  await f.context.saveBooking("bank_transfer", "full", false, true);
  assert.equal(f.calls.filter(call => call[0] === "bank").length, 0);
  assert.equal(f.calls.filter(call => call[0] === "create" || call[0] === "checkout").length, 0);
  assert.match(f.routes[0], /bookings\/view/);
});

test("Save for Customer Review persists one unpaid booking without opening checkout", async () => {
  const f = setup();
  f.form.paymentMethod = "razorpay";
  await f.context.saveBooking(undefined, "advance", true);
  assert.equal(f.calls.filter(call => call[0] === "create").length, 1);
  assert.equal(f.calls.filter(call => call[0] === "checkout" || call[0] === "bank").length, 0);
  assert.equal(f.calls.filter(call => call[0] === "reviewLink").length, 1);
  assert.match(f.routes[0], /bookings\/view/);
});

test("Advance selects the amount; the send button saves and requests WhatsApp without opening Razorpay", async () => {
  const f = setup({ paid: true }); await f.select("razorpay");
  assert.equal(f.calls.filter(call => call[0] === "create").length, 0);
  await f.pay("advance");
  assert.equal(f.calls.filter(call => call[0] === "create").length, 0);
  await f.open();
  assert.equal(f.calls.find(call => call[0] === "create")[1].paymentOption, "advance");
  assert.equal(f.calls.find(call => call[0] === "create")[1].paymentMethod, "razorpay");
  assert.equal(f.calls.filter(call => call[0] === "checkout").length, 0);
  assert.equal(f.calls.find(call => call[0] === "create")[1].sendPaymentDetails, true);
  assert.match(f.routes[0], /bookings\/view/);
});
test("choosing bank transfer waits for the send action and does not create a provider identifier", async () => {
  const f = setup(); await f.select("bank_transfer");
  assert.equal(f.calls.filter(call => call[0] === "create").length, 0);
  await f.open();
  assert.equal(f.calls.find(call => call[0] === "create")[1].sendPaymentDetails, true);
  assert.equal(f.calls.filter(call => call[0] === "bank").length, 0);
  assert.equal(f.calls.filter(call => call[0] === "checkout").length, 0);
  assert.match(f.routes[0], /bookings\/view/);
});
test("incomplete forms cannot start payment or create bookings", async () => {
  for (const options of [{ valid: false }]) {
    const f = setup(options); await f.select("razorpay"); await f.pay("advance"); await f.open();
    assert.equal(f.calls.filter(call => call[0] === "create").length, 0);
  }
});

test("admin can save and send T&C without lead traveller OTP verification", async () => {
  const f = setup({ verified: false });
  await f.context.saveBooking(undefined, "advance", true);
  const created = f.calls.find(call => call[0] === "create");
  assert.ok(created);
  assert.equal(created[1].leadVerificationToken, undefined);
  assert.equal(f.calls.filter(call => call[0] === "reviewLink").length, 1);
});
test("closing checkout preserves one unpaid booking and cannot create a duplicate on repeated save", async () => {
  const f = setup(); await f.select("razorpay"); await f.pay("advance"); await f.context.saveBooking("razorpay");
  assert.equal(f.calls.filter(call => call[0] === "create").length, 1);
  assert.equal(f.context.savedPaymentBooking.current.paymentStatus, "pending");
});
test("notification failure preserves the saved pending booking for resend", async () => {
  const f = setup({ bankError: true }); await f.select("bank_transfer"); await f.open();
  assert.match(f.routes[0], /bookings\/view/);
  assert.equal(f.calls.filter(call => call[0] === "create").length, 1);
  assert.equal(f.context.savedPaymentBooking.current.paymentStatus, "pending");
});
test("choosing cash or cheque does not automatically submit the booking or launch checkout", async () => {
  for (const method of ["cash", "cheque"]) {
    const f = setup(); await f.select(method);
    assert.equal(f.calls.filter(call => call[0] === "create" || call[0] === "checkout" || call[0] === "bank").length, 0);
  }
});

test("Full is passed to the saved payment notification when the previous selection was Advance", async () => {
  const f = setup({ paid: true }); await f.select("razorpay");
  assert.equal(f.form.paymentOption, "advance");
  await f.pay("full");
  assert.equal(f.calls.filter(call => call[0] === "checkout").length, 0);
  await f.open();
  assert.equal(f.calls.find(call => call[0] === "create")[1].paymentOption, "full");
  assert.equal(f.calls.filter(call => call[0] === "checkout").length, 0);
});
test("Cash and Cheque Pay Now controls only change the amount selection", async () => {
  for (const method of ["cash", "cheque"]) {
    const f = setup(); await f.select(method); await f.pay("full");
    assert.equal(f.calls.filter(call => call[0] === "create" || call[0] === "checkout").length, 0);
    assert.equal(f.calls.find(call => call[0] === "option")[1], "full");
  }
});

test("checkout cannot open until Advance or Full is explicitly selected", async () => {
  const f = setup(); await f.select("razorpay"); await f.open();
  assert.equal(f.calls.filter(call => call[0] === "create" || call[0] === "checkout").length, 0);
});
test("existing unpaid bookings use the selected Full option without creating another booking", async () => {
  const booking = { id: "existing", paymentMode: "online", paymentStatus: "pending", paymentOption: "advance" };
  const f = setup({ selectedBooking: booking }); f.context.mode = "view"; await f.pay("full"); await f.open();
  assert.equal(f.calls.find(call => call[0] === "sendDetails")[2].paymentOption, "full");
  assert.equal(f.calls.filter(call => call[0] === "create" || call[0] === "checkout").length, 0);
});

test("payment send actions require explicit transactional consent before saving or sending", async () => {
  for (const method of ["razorpay", "bank_transfer"]) {
    const f = setup({ consent: false }); await f.select(method); await f.pay("advance"); await f.open();
    assert.equal(f.calls.filter(call => ["create", "sendDetails", "bank", "checkout"].includes(call[0])).length, 0);
    assert.match(f.calls.find(call => call[0] === "error")[1], /consent required/);
  }
});

test("customise conversion preserves its tour catalogue when starting payment", async () => {
  const f = setup({ tourScope: "customise" });
  await f.select("bank_transfer");
  await f.open();
  assert.equal(f.calls.find(call => call[0] === "create")[1].tourScope, "customise");
});

test("group enquiry conversion preserves its category when starting payment", async () => {
  const f = setup({ sourceEnquiryCategory: "group" });
  await f.select("bank_transfer");
  await f.open();
  assert.equal(f.calls.find(call => call[0] === "create")[1].sourceEnquiryCategory, "group");
});
