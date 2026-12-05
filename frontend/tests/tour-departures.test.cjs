const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function load(relative, dependencies = {}) {
  const filename = path.resolve(__dirname, relative);
  const loaded = new Module(filename, module);
  loaded.require = name => Object.hasOwn(dependencies, name) ? dependencies[name] : module.require(name);
  loaded._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
  return loaded.exports;
}
const selector = load("../lib/tour-departures.ts");
const { buildUpcomingTourCards } = load("../lib/home-travel.ts", {
  "@/lib/api": { apiBaseUrl: "http://localhost:5000" },
  "./tour-departures": selector,
});
const now = new Date("2026-10-22T10:00:00+05:30");
const tour = { tourId: "ELLORA", tourName: "Ellora", durationDn: "3 Days", galleryImages: [], destinationId: "INDIA" };
const departure = (departureId, date, overrides = {}) => ({
  id: departureId, departureId, tourId: "ELLORA", departureDate: date,
  returnDate: date && Number.isFinite(Date.parse(date)) ? new Date(Date.parse(date) + 86400000 * 3).toISOString() : null,
  status: "scheduled", seatsAvailable: 5, priceAdult: 1000, bookingDeadline: null, ...overrides,
});
const old = departure("old", "2026-09-05T00:00:00+05:30");
const soldOut = departure("full", "2026-11-01T00:00:00+05:30", { seatsAvailable: 0 });
const next = departure("next", "2026-11-16T00:00:00+05:30");
const later = departure("later", "2026-12-01T00:00:00+05:30");

test("remaining seats always use capacity minus filled seats, including zero capacity", () => {
  const inconsistent = departure("badami", later.departureDate, { totalSeats: 25, filledSeats: 1, seatsAvailable: 15 });
  assert.equal(selector.getDepartureSeatsLeft(inconsistent), 24);
  assert.equal(selector.getDepartureTotalSeats(inconsistent), 25);
  assert.equal(selector.getDepartureFilledSeats(inconsistent), 1);
  assert.equal(selector.getDepartureTotalSeats({ ...inconsistent, totalSeats: 9 }), 9);
  assert.equal(selector.getDepartureSeatsLeft({ ...inconsistent, totalSeats: 0 }), 0);
  assert.equal(selector.getDepartureSeatsLeft({ ...inconsistent, filledSeats: 30 }), 0);
  assert.equal(selector.getDepartureSeatsLeft({ ...inconsistent, filledSeats: 0 }), 25);
  assert.equal(selector.getDepartureSeatsLeft(departure("legacy", later.departureDate)), 5);
});

test("eligibility uses the same remaining-seat calculation as the cards", () => {
  const full = departure("full-count", next.departureDate, { totalSeats: 25, filledSeats: 25, seatsAvailable: 15 });
  const available = departure("available-count", later.departureDate, { totalSeats: 25, filledSeats: 1, seatsAvailable: 0 });
  assert.deepEqual(selector.getBookableDepartures([full, available], now), [available]);
});

test("inconsistent offers flagged by the API and completed departures cannot be offered", () => {
  const invalid = departure("bad-offer", next.departureDate, { validationErrors: [{ path: "returnDate", message: "Duration does not match the tour." }] });
  const completed = departure("completed", next.departureDate, { status: "completed" });
  assert.deepEqual(selector.getBookableDepartures([invalid, completed, later], now), [later]);
});

test("Rustic skips January and selects December with that departure's price", () => {
  const january = departure("jan", "2026-01-07", { priceAdult: 49000 });
  const december = departure("dec", "2026-12-16", { priceAdult: 51000 });
  assert.equal(selector.getNextBookableDeparture([january, december], now), december);
  assert.equal(selector.getNextBookableDeparture([january, december], now).priceAdult, 51000);
});

test("Ellora selects 16 November, skipping September and sold-out November departures", () => {
  const input = [later, old, soldOut, next];
  assert.equal(selector.getNextBookableDeparture(input, now), next);
  assert.deepEqual(selector.getBookableDepartures(input, now), [next, later]);
  assert.deepEqual(input, [later, old, soldOut, next]);
});

test("invalid, closed, cancelled, coming-soon and expired bookings are excluded", () => {
  const input = [old, soldOut,
    departure("invalid", "invalid"), departure("missing", null),
    departure("closed", next.departureDate, { status: "closed" }),
    departure("cancelled", next.departureDate, { status: "cancelled" }),
    departure("soon", next.departureDate, { status: "coming_soon" }),
    departure("expired", next.departureDate, { bookingDeadline: "2026-10-21" }),
    departure("unpriced", next.departureDate, { priceAdult: 0 }),
    departure("no-return", next.departureDate, { returnDate: null }),
    departure("fallback-departure-1", next.departureDate),
  ];
  assert.equal(selector.getNextBookableDeparture(input, now), undefined);
});

test("same-day departures and deadlines use the India calendar day", () => {
  const indiaMidnight = new Date("2026-10-22T19:00:00Z"); // 23 October in India.
  const yesterday = departure("yesterday", "2026-10-22T00:00:00+05:30");
  const today = departure("today", "2026-10-23T00:00:00+05:30", { bookingDeadline: "2026-10-23" });
  assert.deepEqual(selector.getBookableDepartures([yesterday, today], indiaMidnight), [today]);
});

test("curated cards replace pinned old or later dates with the next bookable departure", t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  for (const departureId of ["old", "full", "later"]) {
    const cards = buildUpcomingTourCards([tour], [later, old, soldOut, next], 6,
      [{ tourId: "ELLORA", departureId, sortOrder: 0 }]);
    assert.equal(cards.length, 1);
    assert.match(cards[0].date, /16.*Nov.*2026/);
  }
});

test("automatic cards use one next departure per tour and never fall back to past dates", t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  const cards = buildUpcomingTourCards([tour], [later, old, soldOut, next]);
  assert.equal(cards.length, 1);
  assert.match(cards[0].date, /16.*Nov.*2026/);
  assert.deepEqual(buildUpcomingTourCards([tour], [old, soldOut]), []);
  assert.deepEqual(buildUpcomingTourCards([tour], [old, soldOut], 6,
    [{ tourId: "ELLORA", departureId: "old", sortOrder: 0 }]), []);
});

test("three curated tours keep their order and fill six slots with distinct upcoming tours", t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  const tours = Array.from({ length: 8 }, (_, index) => ({ ...tour, tourId: `TOUR-${index}`, tourName: `Tour ${index}` }));
  const departures = tours.map((item, index) => departure(`DEP-${index}`, `2026-11-${10 + index}`, { tourId: item.tourId }));
  departures.push(departure("DEP-0-LATER", "2026-12-01", { tourId: "TOUR-0" }));
  const curated = [
    { tourId: "TOUR-7", sortOrder: 2 },
    { tourId: "TOUR-5", sortOrder: 0 },
    { tourId: "TOUR-2", sortOrder: 1 },
  ];
  assert.deepEqual(buildUpcomingTourCards(tours, departures, 6, curated).map(card => card.tourId),
    ["TOUR-5", "TOUR-2", "TOUR-7", "TOUR-0", "TOUR-1", "TOUR-3"]);
});

test("fewer than six eligible tours do not produce sold-out or invented filler cards", t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  const tours = [tour, { ...tour, tourId: "OTHER" }, { ...tour, tourId: "SOLD-OUT" }];
  const departures = [next, departure("OTHER-NEXT", "2026-12-01", { tourId: "OTHER" }),
    departure("SOLD-OUT-NEXT", "2026-12-02", { tourId: "SOLD-OUT", seatsAvailable: 0 })];
  const cards = buildUpcomingTourCards(tours, departures, 6, [{ tourId: tour.tourId, sortOrder: 0 }]);
  assert.deepEqual(cards.map(card => card.tourId), ["ELLORA", "OTHER"]);
});

test("five scheduled tours include a real coming-soon tour as the sixth card without enabling booking", t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  const tours = Array.from({ length: 6 }, (_, index) => ({ ...tour, tourId: `TOUR-${index}`, tourName: `Tour ${index}` }));
  const departures = tours.map((item, index) => departure(`DEP-${index}`, `2026-11-${10 + index}`, { tourId: item.tourId }));
  const comingSoon = { ...departures[5], status: "coming_soon", departureDate: null, returnDate: null, bookingDeadline: null };
  departures[5] = comingSoon;
  const cards = buildUpcomingTourCards(tours, departures);
  assert.equal(cards.length, 6);
  assert.deepEqual(cards.map(card => card.tourId), tours.map(item => item.tourId));
  assert.equal(cards[5].date, "Coming Soon");
  assert.equal(selector.getNextBookableDeparture([comingSoon], now), undefined);
});

test("public display rejects invalid and past dates, including in-progress trips, but retains undated coming-soon records", () => {
  const soon = departure("soon", null, { status: "coming_soon", returnDate: null });
  const inProgress = departure("started", "2026-10-21", { returnDate: "2026-10-29" });
  const invalid = departure("bad-return", "2026-10-23", { returnDate: "2026-10-22" });
  const missingId = departure("", next.departureDate);
  const legacy = departure("fallback-departure-generated", next.departureDate);
  assert.deepEqual(selector.getVisibleTourDepartures([old, inProgress, invalid, missingId, legacy, next, soon], now), [next, soon]);
});

test("India calendar dates remain consistent for midnight offsets and UTC dates", () => {
  assert.equal(selector.getTravelDay("2026-12-05T18:30:00Z"), "2026-12-06");
  const calendarDate = selector.getTravelCalendarDate("2026-12-06T00:00:00+05:30");
  assert.equal(calendarDate.getFullYear(), 2026);
  assert.equal(calendarDate.getMonth(), 11);
  assert.equal(calendarDate.getDate(), 6);
  assert.ok(Number.isNaN(selector.getTravelCalendarDate("invalid").getTime()));
});

test("public API requests bypass cached dates and reject expired or unrelated rows in responses", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  const { listPublicTourDepartures } = load("../lib/home-travel.ts", {
    "./tour-departures": selector,
    "@/lib/api": { apiRequest: async (endpoint, options) => {
      assert.equal(endpoint, "/api/tours/departures?tourId=ELLORA");
      assert.equal(options.cache, "reload");
      return { data: { departures: [old, next, { ...later, tourId: "OTHER" }] } };
    } },
  });
  assert.deepEqual((await listPublicTourDepartures("ELLORA")).data.departures, [next]);
});

test("open pages refresh at India midnight, on focus and on visibility, and clean up timers", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: Date.parse("2026-12-05T18:29:59Z") });
  const oldWindow = global.window;
  const oldDocument = global.document;
  const listeners = new Map();
  const events = { addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: name => listeners.delete(name) };
  global.window = { ...events };
  global.document = { ...events, visibilityState: "visible" };
  t.after(() => { global.window = oldWindow; global.document = oldDocument; });
  const { subscribeToDepartureRefresh } = load("../lib/use-live-departures.ts", {
    "./tour-departures": selector, "./home-travel": {},
  });
  const today = departure("today", "2026-12-05T00:00:00+05:30");
  let calls = 0;
  let visible;
  const stop = subscribeToDepartureRefresh(() => {
    calls += 1;
    visible = selector.getVisibleTourDepartures([today]);
  });
  assert.equal(calls, 1);
  assert.deepEqual(visible, [today]);
  t.mock.timers.tick(1000);
  assert.equal(calls, 2);
  assert.deepEqual(visible, []);
  global.document.visibilityState = "hidden";
  t.mock.timers.tick(60000);
  assert.equal(calls, 2);
  global.document.visibilityState = "visible";
  listeners.get("focus")();
  listeners.get("visibilitychange")();
  assert.equal(calls, 4);
  stop();
  t.mock.timers.tick(86400000);
  assert.equal(calls, 4);
  assert.equal(listeners.size, 0);
});

test("wishlist dates use current bookable departures and never reuse a saved date label", t => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  const filename = path.resolve(__dirname, "../components/user-dashboard/wishlist-page-content.tsx");
  const ast = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ["getNextDeparture", "buildSnapshotDisplay"];
  const source = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text))
    .map(node => node.getText(ast)).join("\n");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const helpers = new Function("getNextBookableDeparture", "fallbackImages", compiled + "\nreturn {getNextDeparture, buildSnapshotDisplay};")(
    selector.getNextBookableDeparture, ["fallback.webp"]);
  assert.equal(helpers.getNextDeparture([old]), undefined);
  assert.equal(helpers.getNextDeparture([old, later, next]), next);
  const saved = helpers.buildSnapshotDisplay({ tourId: "ELLORA", savedAt: "2026-09-01",
    snapshot: { title: "Ellora", nextDepartureLabel: "05 Sep 2026" } });
  assert.equal(saved.nextDepartureLabel, "Coming Soon");
  assert.equal(saved.title, "Ellora");
});
