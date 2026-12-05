/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test harness loads the PDF module in a VM. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { jsPDF } = require("jspdf");
class TestDate extends Date {
  constructor(value = "2026-12-05T12:00:00+05:30") { super(value); }
  static now() { return new Date("2026-12-05T12:00:00+05:30").getTime(); }
}

function compile(source, dependencies) {
  const testModule = { exports: {} };
  const result = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  }, reportDiagnostics: true });
  assert.equal(result.diagnostics.length, 0);
  vm.runInNewContext(result.outputText, {
    module: testModule, exports: testModule.exports, URL, console, Date: TestDate,
    window: { location: { href: "https://ancienttrails.in/tours/test" } },
    require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name),
  });
  return testModule.exports;
}

function harness() {
  let contact = { primaryCalling: "+91 98765 43210", landline: "020 12345678",
    emailId: "trails@example.com" };
  const documents = [];
  let backendDepartures = payload.departures;
  let departureError = false;
  const selectors = compile(fs.readFileSync(path.join(__dirname, "../lib/tour-departures.ts"), "utf8"), {});
  const travel = compile(fs.readFileSync(path.join(__dirname, "../lib/home-travel.ts"), "utf8"), {
    "./tour-departures": selectors,
    "@/lib/api": { apiBaseUrl: "http://localhost:5000", apiRequest: async (endpoint, options) => {
      assert.equal(endpoint, "/api/tours/departures?tourId=AT-123");
      assert.equal(options.cache, "reload");
      if (departureError) throw new Error("Departures unavailable");
      return { data: { departures: backendDepartures } };
    } },
  });
  const settings = compile(fs.readFileSync(path.join(__dirname, "../lib/site-settings.ts"), "utf8"), {
    "@/lib/api": { apiRequest: async endpoint => {
      assert.equal(endpoint, "/api/site-settings");
      if (!contact) throw new Error("Settings unavailable");
      return { data: { settings: { contact } } };
    } },
  });
  function RecordingPdf(options) {
    const doc = new jsPDF(options);
    const calls = [];
    for (const method of ["text", "line", "roundedRect", "circle"]) {
      const original = doc[method];
      doc[method] = (...args) => {
        calls.push({ method, args, color: doc.getDrawColor(), page: doc.getNumberOfPages() });
        return original.apply(doc, args);
      };
    }
    doc.save = filename => documents.push({ filename, doc, calls, pdf: doc.output(),
      text: calls.filter(call => call.method === "text")
        .map(call => Array.isArray(call.args[0]) ? call.args[0].join(" ") : call.args[0]).join("\n") });
    return doc;
  }
  const source = fs.readFileSync(path.join(__dirname,
    "../app/tours/[tourId]/_components/download-itinerary-button.tsx"), "utf8");
  const itinerary = compile(source + `
    loadPdfFonts = async () => ({ body: "helvetica", script: "times" });
    getImageDataUrl = async () => "";
    renderLucideIconDataUrl = async () => "";
    module.exports.download = downloadTourItineraryPdf;
  `, {
    jspdf: { jsPDF: RecordingPdf },
    "@/lib/site-settings": settings,
    "@/lib/site-logo": { fetchSiteLogoUrl: async () => "" },
    "@/lib/pdf-image": {},
    "@/lib/home-travel": travel,
    "@/lib/tour-departures": selectors,
  });
  return { settings, documents, download: itinerary.download,
    setDepartures: value => { backendDepartures = value; },
    failDepartures: () => { departureError = true; },
    setContact: value => { contact = value; } };
}

const payload = {
  tour: { tourName: "Badami and Hampi", tourId: "AT-123", durationDn: "6 Days",
    description: "Explore temples and monuments.", difficulty: "Moderate",
    inclusions: ["Hotel stay", "Breakfast"], exclusions: ["Flights", "Travel insurance"] },
  destinations: [], expert: { fullName: "Tour Expert", expertiseTags: [], qualifications: [] },
  itineraryDays: [{ dayNumber: 1, title: "Explore Hampi", summary: "A guided heritage walk.", placesVisited: ["Hampi"] }],
  departures: [{ id: "real-departure", departureId: "AT-123-DEP", tourId: "AT-123",
    departureDate: "2027-02-04", returnDate: "2027-02-09", priceAdult: 35500,
    status: "scheduled", seatsAvailable: 10 }], gstPercentage: 5,
};

test("downloaded itinerary uses admin contacts and refreshes them for subsequent downloads", async () => {
  const h = harness();
  await h.download(payload);
  assert.match(h.documents[0].text, /Call Us: \+91 98765 43210 \| 020 12345678/);
  assert.match(h.documents[0].text, /Mail Us: trails@example.com/);
  h.setContact({ primaryCalling: "+91 90000 11111", landline: "", emailId: "updated@example.com" });
  await h.download(payload);
  assert.match(h.documents[1].text, /Call Us: \+91 90000 11111/);
  assert.match(h.documents[1].text, /Mail Us: updated@example.com/);
  assert.doesNotMatch(h.documents[1].text, /trails@example.com/);
});

test("PDF overview contains only a full-width Tour Highlights card; other pricing remains", async () => {
  const h = harness();
  await h.download(payload);
  const { text, doc, calls } = h.documents[0];
  assert.match(text, /Tour Highlights/);
  assert.doesNotMatch(text, /Tour Price/);
  assert.match(text, /Accommodation & Pricing/);
  assert.match(text, /35,500/);
  const title = calls.find(call => call.method === "text" && call.args[0] === "Tour Highlights");
  assert.ok(calls.some(call => call.method === "roundedRect" && call.page === title.page &&
    call.args[0] === 34 && call.args[1] === title.args[2] - 20 &&
    call.args[2] === doc.internal.pageSize.getWidth() - 68));
  assert.match(text, /6 Days/);
  assert.match(text, /Open for booking/);
});

test("inclusions and exclusions use green vector ticks and red crosses even when image icons fail", async () => {
  const h = harness();
  await h.download(payload);
  const { calls } = h.documents[0];
  for (const [items, color] of [[payload.tour.inclusions, "#2faa5d"], [payload.tour.exclusions, "#dc2626"]]) {
    const colorSample = new jsPDF();
    colorSample.setDrawColor(color);
    const lines = calls.filter(call => call.method === "line" && call.color === colorSample.getDrawColor());
    assert.equal(lines.length, items.length * 2);
    for (const item of items) {
      const text = calls.find(call => call.method === "text" &&
        Array.isArray(call.args[0]) && call.args[0].includes(item));
      assert.ok(text, item);
      assert.equal(lines.filter(line => line.page === text.page &&
        Math.abs(line.args[1] - text.args[2]) <= 4).length, 2);
    }
  }
});

test("settings failure keeps PDF download working with the existing site contact fallback", async () => {
  const h = harness();
  h.setContact(null);
  h.setDepartures([]);
  await h.download({ ...payload, departures: [] });
  assert.match(h.documents[0].text, new RegExp("Mail Us: " + h.settings.defaultSiteContactSettings.emailId.replaceAll(".", "\\.")));
  assert.match(h.documents[0].text, /Coming Soon/);
  assert.ok(h.documents[0].pdf.startsWith("%PDF-"));
});

test("PDF ignores stale page dates and uses only verified upcoming backend departures for this tour", async () => {
  const h = harness();
  const base = payload.departures[0];
  h.setDepartures([
    { ...base, departureDate: "2026-12-04", returnDate: "2026-12-10" },
    { ...base, departureId: "OTHER", tourId: "OTHER", departureDate: "2026-12-25" },
    { ...base, departureId: "INVALID", departureDate: "not-a-date" },
    { ...base, departureId: "CANCELLED", status: "cancelled" },
    { ...base, departureId: "BAD-RETURN", returnDate: "2026-12-01" },
    { ...base, departureId: "UPDATED", departureDate: "2027-03-15", returnDate: "2027-03-20", priceAdult: 42000 },
  ]);
  await h.download(payload);
  const { text } = h.documents[0];
  assert.match(text, /15 Mar 2027/);
  assert.match(text, /42,000/);
  assert.doesNotMatch(text, /04 Dec 2026|25 Dec 2026|04 Feb 2027|35,500/);
});

test("PDF with only expired dates omits all departure dates and prices", async () => {
  const h = harness();
  h.setDepartures([{ ...payload.departures[0], departureDate: "2026-01-01", returnDate: "2026-01-06" }]);
  await h.download(payload);
  assert.match(h.documents[0].text, /Coming Soon/);
  assert.doesNotMatch(h.documents[0].text, /01 Jan 2026|06 Jan 2026|35,500/);
});

test("PDF refuses stale dates when the backend cannot verify departures", async () => {
  const h = harness();
  h.failDepartures();
  await assert.rejects(h.download(payload), /Departures unavailable/);
  assert.equal(h.documents.length, 0);
});
