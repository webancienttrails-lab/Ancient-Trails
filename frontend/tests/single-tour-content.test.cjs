const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '../..');
const page = 'frontend/app/tours/[tourId]/_components/single-tour-page.tsx';

function parse(file) {
  const filename = path.join(root, file);
  return ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
function run(code, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(code, { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { module, exports: module.exports, require, URL, ...globals });
  return module.exports;
}
function functions(file, names, globals = {}) {
  const ast = parse(file), found = [];
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) found.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(found.length, names.length);
  return run(found.join('\n') + '\nmodule.exports = {' + names.join(',') + '};', globals);
}
const { getTravelRouteEmbedUrl } = functions('frontend/lib/travel-route-video.ts', ['getTravelRouteEmbedUrl']);
const icon = () => null;
const cn = (...classes) => classes.filter(Boolean).join(' ');

test('docked tour tabs keep the mobile header visible and preserve desktop behavior', () => {
  const ast = parse(page);
  let effect;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' &&
        node.arguments[0]?.getText(ast).includes('root.classList.toggle(') &&
        node.arguments[0].getText(ast).includes('"tour-tabs-docked"')) {
      effect = node.arguments[0].getText(ast);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(effect, 'Tour tab docking effect exists');
  for (const [width, top, expected] of [[390, 60, false], [768, 0, false], [1280, 0, true], [1280, 200, false]]) {
    const classes = new Set();
    const classList = {
      toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); },
      remove(name) { classes.delete(name); },
    };
    const mount = run('module.exports = ' + effect, {
      document: {
        documentElement: { classList },
        querySelector: () => ({ getClientRects: () => [1], getBoundingClientRect: () => ({ top }) }),
      },
      window: {
        matchMedia: query => ({ matches: query.includes('min-width') ? width >= 1024 : width < 640 }),
        addEventListener() {}, removeEventListener() {}, cancelAnimationFrame() {},
      },
    });
    const cleanup = mount();
    assert.equal(classes.has('tour-tabs-docked'), expected, `Header docking at ${width}px, tabs at ${top}px`);
    cleanup();
    assert.equal(classes.has('tour-tabs-docked'), false, 'Docking state clears on unmount');
  }
});

test('route links support watch, share, embed, Shorts and live URLs; reject unrelated or malformed links', () => {
  for (const link of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12', 'https://youtu.be/dQw4w9WgXcQ?si=test',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://m.youtube.com/shorts/dQw4w9WgXcQ',
    'https://youtube.com/live/dQw4w9WgXcQ']) {
    assert.equal(getTravelRouteEmbedUrl(link), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  }
  for (const link of ['', 'bad', 'javascript:alert(1)', 'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'https://example.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/invalid', 'https://youtube.com/playlist?list=abc']) {
    assert.equal(getTravelRouteEmbedUrl(link), '');
  }
});

test('route card is absent without a video and renders an accessible responsive player when configured', () => {
  const { TravelRouteCard } = functions(page, ['TravelRouteCard'], { getTravelRouteEmbedUrl, MapPin: icon, cn });
  const render = tour => renderToStaticMarkup(React.createElement(TravelRouteCard, { tour }));
  assert.equal(render({ tourName: 'Badami to Hampi' }), '');
  const html = render({ tourName: 'Badami to Hampi', travelRouteVideo: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.match(html, /Travel Route/);
  assert.match(html, /title="Badami to Hampi travel route animation"/);
  assert.match(html, /youtube-nocookie.com\/embed\/dQw4w9WgXcQ/);
  assert.match(html, /loading="lazy"/);
});

test('inclusion and exclusion items render tick and cross icons without numbered markers', () => {
  const icons = functions(page, ['InclusionStatusIcon', 'ListBlock'], { cn,
    Check: () => React.createElement('svg', { 'data-icon': 'check' }),
    X: () => React.createElement('svg', { 'data-icon': 'cross' }),
  });
  for (const [included, name, color] of [[true, 'check', '2faa5d'], [false, 'cross', 'red-600']]) {
    const html = renderToStaticMarkup(React.createElement(icons.ListBlock, { items: ['Airport transfers'], included }));
    assert.match(html, /<ul/);
    assert.match(html, new RegExp('data-icon="' + name + '"'));
    assert.ok(html.includes(color));
    assert.equal(html.includes('<ol'), false);
  }
});

const phoneFunctions = ['sanitizeMobileNumber', 'getMobileDigits', 'isValidMobileNumber', 'MobileNumberHint'];
test('phone hints appear for short and oversized numbers and clear for ten digits or a pasted India country code', () => {
  const { MobileNumberHint, isValidMobileNumber } = functions(page, phoneFunctions, { Info: icon });
  for (const value of ['123', '987654321', '98765432101']) {
    assert.equal(isValidMobileNumber(value), false);
    assert.match(renderToStaticMarkup(React.createElement(MobileNumberHint, { value, id: 'hint', allowCountryCode: true })), /10-digit mobile number/);
  }
  for (const value of ['9876543210', '+91 98765-43210']) {
    assert.equal(isValidMobileNumber(value), true);
    assert.equal(renderToStaticMarkup(React.createElement(MobileNumberHint, { value, id: 'hint', allowCountryCode: true })), '');
  }
});

test('booking sections are hidden at every viewport until their stage, with room and details sharing stage two', () => {
  for (const stage of [0, 1, 2, 4]) {
    const { BookingStep } = functions(page, ['BookingStep'], { cn, useBookingFlow: () => ({ stage }) });
    for (const mobileStage of [0, 1, 2, 4]) {
      const html = renderToStaticMarkup(React.createElement(BookingStep, { mobileStage, step: String(mobileStage), title: 'Step' }, 'Fields'));
      assert.equal(/hidden=""/.test(html), mobileStage !== stage);
    }
  }
});

test('booking progression requires authentication, traveller dates, accommodation and details before review', () => {
  function setup(overrides) {
    const transitions = [], warnings = [], reviews = [];
    const globals = { checkoutStatus: 'idle', offlineRequestKey: '', bookingCompletionKey: '', bookingStage: 0,
      isLeadAuthenticated: true, selectedDeparture: {}, bookingValidationErrors: [], selectedChildren: [],
      selectedAccommodationOption: {}, canBookSeat: true, bookingReminder: 'Complete details',
      toast: { warning: (...args) => warnings.push(args) }, focusBookingDetail() {}, handleIncompleteBooking() {},
      changeBookingStage: stage => transitions.push(stage), openBookingReview: () => reviews.push(true), ...overrides };
    const { continueMobileBooking } = functions(page, ['continueMobileBooking'], globals);
    continueMobileBooking();
    return { transitions, warnings, reviews };
  }
  assert.deepEqual(setup({ isLeadAuthenticated: false }).transitions, []);
  assert.deepEqual(setup({}).transitions, [1]);
  assert.deepEqual(setup({ bookingStage: 1, selectedChildren: [{}] }).transitions, []);
  assert.deepEqual(setup({ bookingStage: 1 }).transitions, [2]);
  assert.deepEqual(setup({ bookingStage: 2, selectedAccommodationOption: null }).transitions, []);
  assert.deepEqual(setup({ bookingStage: 2, canBookSeat: false }).transitions, []);
  const complete = setup({ bookingStage: 2 });
  assert.deepEqual(complete.transitions, [4]);
  assert.equal(complete.reviews.length, 1);
});

test('backend validates the route video field and keeps it optional for existing tours', () => {
  const ast = parse('backend/src/controllers/tour.controller.ts');
  let initializer;
  function visit(node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'travelRouteVideo' && node.initializer.getText(ast).startsWith('textField')) initializer = node.initializer.getText(ast);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(initializer);
  const z = require(path.join(root, 'backend/node_modules/zod')).z;
  const schema = run('module.exports = ' + initializer, { textField: max => z.string().trim().max(max).default('') });
  assert.equal(schema.parse(undefined), '');
  assert.equal(schema.parse(' https://youtu.be/dQw4w9WgXcQ '), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(schema.safeParse('https://example.com/watch?v=dQw4w9WgXcQ').success, false);
  assert.equal(schema.safeParse('https://youtu.be/invalid').success, false);
});

test('admin add/edit payload preserves the route link and Ex-City and handles older records', () => {
  const names = ['createTourPayload', 'tourToForm', 'normalizeDestinationIds', 'parseTextList'];
  const { createTourPayload, tourToForm } = functions('admin/app/tours/page.tsx', names, { getTourDestinationIds: () => ['INDIA'] });
  const tour = { tourId: 'TOUR', tourName: 'Route', tourType: 'Domestic', destinationId: 'INDIA', destinationIds: ['INDIA'],
    durationDn: '3D/2N', category: '', difficulty: '', bestSeason: '', description: '', inclusions: [], exclusions: [],
    expertId: '', notes: '', bannerImage: '', galleryImages: [], video: '', exCity: ' Pune ',
    travelRouteVideo: ' https://youtu.be/dQw4w9WgXcQ ' };
  const payload = createTourPayload(tourToForm(tour));
  assert.equal(payload.exCity, 'Pune');
  assert.equal(payload.travelRouteVideo, 'https://youtu.be/dQw4w9WgXcQ');
  delete tour.exCity; delete tour.travelRouteVideo;
  const old = createTourPayload(tourToForm(tour));
  assert.equal(old.exCity, '');
  assert.equal(old.travelRouteVideo, '');
});

test('tour model and public responses preserve route content and default older records safely', async () => {
  const { createRequire } = require('node:module');
  const backendRequire = createRequire(path.join(root, 'backend/package.json'));
  const { Tour } = run(fs.readFileSync(path.join(root, 'backend/src/models/tour.model.ts'), 'utf8'), { require: backendRequire });
  const { formatTour } = functions('backend/src/controllers/tour.controller.ts', ['formatTour', 'getTourDestinationIds', 'normalizeDestinationIds'], {
    normalizeTourFormat: value => value,
  });
  const document = new Tour({ tourId: 'ROUTE', tourName: 'Badami to Hampi', tourType: 'Domestic',
    destinationId: 'INDIA', durationDn: '3D/2N', exCity: ' Pune ', travelRouteVideo: ' https://youtu.be/dQw4w9WgXcQ ' });
  await document.validate();
  const response = formatTour(document);
  assert.equal(response.exCity, 'Pune');
  assert.equal(response.travelRouteVideo, 'https://youtu.be/dQw4w9WgXcQ');
  const old = formatTour(new Tour({ tourId: 'OLD' }));
  assert.equal(old.travelRouteVideo, '');
  assert.equal(old.exCity, '');
});
