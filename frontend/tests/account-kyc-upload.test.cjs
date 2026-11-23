const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../components/user-dashboard/account-page-content.tsx"), "utf8");
const parsed = ts.createSourceFile("account.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ["isInternationalBooking", "BookingKycTravellerCard", "domesticKycDocumentOptions", "internationalKycDocumentOptions", "nriKycDocumentOptions"];
const statements = parsed.statements.filter(node =>
  ts.isFunctionDeclaration(node) && names.includes(node.name?.text) ||
  ts.isVariableStatement(node) && node.declarationList.declarations.some(item => names.includes(item.name.getText(parsed)))
);
assert.equal(statements.length, names.length);
const code = ts.transpileModule(statements.map(node => node.getText(parsed)).join("\n") +
  "\nglobalThis.options = { domestic: domesticKycDocumentOptions, international: internationalKycDocumentOptions, nri: nriKycDocumentOptions };", {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function setup(storedDocumentType = "driving_license") {
  let hook = 0;
  const context = { exports: {}, require,
    useState: () => [hook++ === 0 ? storedDocumentType : "", () => {}],
    useRef: () => ({ current: null }), getGuestName: () => "Test Traveller",
    getErrorMessage: error => error.message, Button: "button", Upload: "span",
    ExternalLink: "span", Trash2: "span", getBookingKycDocumentUrl: value => value,
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

test("My Account offers the same domestic, international and NRI document types as the backend", () => {
  const context = setup();
  const values = options => Array.from(options, option => option.value).sort();
  assert.deepEqual(values(context.options.domestic), ["driving_license", "pan_card", "voter_id"]);
  assert.deepEqual(values(context.options.international), ["pan_card"]);
  assert.deepEqual(values(context.options.nri), ["oci", "pan_card", "visa"]);
  assert.equal(context.isInternationalBooking({ tour: { tourType: "Domestic" }, booking: { guestDetails: [{ countryCode: "+44" }] } }), false);
  assert.equal(context.isInternationalBooking({ tour: { tourType: "International" } }), true);
  assert.equal(context.isInternationalBooking({ destination: { countryRegion: " India " } }), false);
  assert.equal(context.isInternationalBooking({ destination: { countryRegion: " Egypt " } }), true);
});

function elements(node) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}

test("saved document has a separate Remove button that targets that traveller and document", async () => {
  const context = setup();
  let removed;
  const tree = elements(context.BookingKycTravellerCard({
    documentOptions: context.options.domestic, isUploading: false,
    onRemove: async payload => { removed = payload; },
    traveller: { id: "adult-1", type: "adult", kycDocuments: [{ id: "doc-1", documentLabel: "Driving License", fileUrl: "/uploads/license.png" }] },
    travellerIndex: 0,
  }));
  const button = tree.find(node => node.type === "button" && node.props["aria-label"]?.startsWith("Remove Driving License"));
  assert.ok(button);
  assert.equal(button.props.disabled, false);
  assert.ok(tree.some(node => node.type === "a" && node.props.href === "/uploads/license.png"));
  await button.props.onClick();
  assert.equal(removed.documentId, "doc-1");
  assert.equal(removed.travellerId, "adult-1");
});

for (const [previousType, policy, expected] of [["passport", "domestic", "driving_license"], ["driving_license", "international", "pan_card"], ["voter_id", "domestic", "voter_id"]]) {
  test(`upload submits the displayed ${expected} when stored selection is ${previousType}`, async () => {
    const context = setup(previousType);
    let payload;
    const tree = elements(context.BookingKycTravellerCard({
      documentOptions: context.options[policy], isUploading: false,
      onUpload: async value => { payload = value; },
      traveller: { id: "adult-1", type: "adult", kycDocuments: [] }, travellerIndex: 0,
    }));
    assert.equal(tree.find(node => node.type === "select").props.value, expected);
    const file = new File(["fixture"], "document.png", { type: "image/png" });
    await tree.find(node => node.type === "form").props.onSubmit({
      preventDefault() {}, currentTarget: { elements: { namedItem: () => ({ files: [file] }) }, reset() {} },
    });
    assert.equal(payload.documentType, expected);
    assert.equal(payload.travellerId, "adult-1");
    assert.equal(payload.file, file);
  });
}
