const test = require('node:test');
const assert = require('node:assert/strict');
const { TourIdCounter: Counter } = require('../dist/models/tourIdCounter.model');
const ids = require('../dist/services/tour-id.service');
const { Tour } = require('../dist/models/tour.model');
const { Destination } = require('../dist/models/destination.model');
const notifications = require('../dist/services/notifications/notification-events.service');
const controller = require('../dist/controllers/tour.controller');

function fixture(t, records = [], initial = {}) {
  const counters = new Map(Object.entries(initial));
  const model = {
    modelName: 'Tour',
    find(filter) {
      return { select() { return this; }, lean() { return this; }, async *cursor() {
        yield* records.filter(tour => filter.tourId.test(tour.tourId));
      } };
    },
  };
  t.mock.method(Counter, 'findById', key => ({ lean: async () => counters.has(key) ? { value: counters.get(key) } : null }));
  t.mock.method(Counter, 'updateOne', async (filter, update) => {
    counters.set(filter._id, Math.max(counters.get(filter._id) || 0, update.$max.value));
  });
  t.mock.method(Counter, 'findOneAndUpdate', async (filter, update) => {
    const value = (counters.get(filter._id) || 0) + update.$inc.value;
    counters.set(filter._id, value);
    return { value };
  });
  return { model, counters };
}

test('new IDs continue above all stored ID formats, independent of the list limit or order', async t => {
  const records = Array.from({ length: 250 }, (_, n) => ({ tourId: `TOUR${n + 1}` }));
  records.push({ tourId: 'AT-TOUR-299' }, { tourId: 'TOUR-300' }, { tourId: 'OLD-NAMED-TOUR' });
  const { model, counters } = fixture(t, records);
  assert.equal(await ids.previewNextTourId(model), 'TOUR301');
  assert.equal(counters.size, 0, 'Viewing the next ID does not reserve one');
  assert.equal(await ids.allocateTourId(model), 'TOUR301');
  assert.equal(await ids.allocateTourId(model), 'TOUR302');
});

test('empty collections start at 001 and concurrent saves allocate distinct consecutive IDs', async t => {
  const { model } = fixture(t);
  assert.equal(await ids.previewNextTourId(model), 'TOUR001');
  const allocated = await Promise.all(Array.from({ length: 50 }, () => ids.allocateTourId(model)));
  assert.equal(allocated[0], 'TOUR001');
  assert.equal(allocated[49], 'TOUR050');
  assert.equal(new Set(allocated).size, 50);
});

test('deleting the highest tour cannot reuse its ID; formatting continues past 999', async t => {
  const { model } = fixture(t, [{ tourId: 'TOUR001' }], { Tour: 999 });
  assert.equal(await ids.previewNextTourId(model), 'TOUR1000');
  assert.equal(await ids.allocateTourId(model), 'TOUR1000');
});

test('customised tours use their own counter and format', async t => {
  const { model } = fixture(t, [{ tourId: 'CUSTOM012' }]);
  const custom = { ...model, modelName: 'CustomiseTour' };
  assert.equal(await ids.allocateTourId(custom), 'CUSTOM013');
  assert.equal(await ids.allocateTourId(model), 'TOUR001');
});

test('concurrent counter initialization retries only duplicate-key errors', async t => {
  const { model } = fixture(t);
  let attempts = 0;
  t.mock.method(Counter, 'updateOne', async () => {
    if (++attempts === 1) throw { code: 11000 };
  });
  assert.equal(await ids.allocateTourId(model), 'TOUR001');
  assert.equal(attempts, 2);
  t.mock.method(Counter, 'updateOne', async () => { throw new Error('Database unavailable'); });
  await assert.rejects(ids.allocateTourId(model), /Database unavailable/);
});

const body = { tourName: 'Heritage Trail', tourType: 'Domestic', tourFormat: 'Long Trails',
  destinationId: 'INDIA', destinationIds: ['INDIA'], durationDn: '3D/2N' };
const response = () => ({ status(code) { this.code = code; return this; }, json(body) { this.body = body; } });
function existingDestinations(t) {
  t.mock.method(Destination, 'find', () => ({ select() { return this; }, lean: async () => [{ destinationId: 'INDIA' }] }));
}

test('create assigns IDs on the server, including omitted or client-supplied IDs', async t => {
  existingDestinations(t);
  let next = 40;
  t.mock.method(ids, 'allocateTourId', async () => `TOUR${++next}`);
  t.mock.method(Tour, 'create', async payload => new Tour(payload));
  for (const tourId of [undefined, 'MANUAL-999']) {
    const res = response();
    await controller.createTour({ baseUrl: '/api/admin/tours', body: { ...body, tourId } }, res);
    assert.equal(res.code, 201);
    assert.equal(res.body.data.tour.tourId, `TOUR${next}`);
  }
});

test('updates reject ID changes but allow ordinary edits and omitted IDs on older records', async t => {
  existingDestinations(t);
  const existing = new Tour({ ...body, tourId: 'AT-TOUR-007' });
  t.mock.method(Tour, 'findById', async () => existing);
  const update = t.mock.method(Tour, 'findByIdAndUpdate', async (_, payload) => {
    assert.equal(payload.tourId, 'AT-TOUR-007');
    return existing;
  });
  t.mock.method(notifications, 'queueTourUpdate', () => {});
  const request = tourId => ({ baseUrl: '/api/admin/tours', params: { id: existing.id }, body: { ...body, tourId } });
  await assert.rejects(controller.updateTour(request('TOUR008'), response()), error => error.statusCode === 400);
  assert.equal(update.mock.callCount(), 0);
  await controller.updateTour(request('AT-TOUR-007'), response());
  await controller.updateTour(request(undefined), response());
  assert.equal(update.mock.callCount(), 2);
});

test('model prevents changing an existing tour ID', () => {
  const tour = new Tour({ ...body, tourId: 'TOUR001' });
  tour.isNew = false;
  tour.tourId = 'TOUR002';
  assert.equal(tour.tourId, 'TOUR001');
});

test('admin lists request numeric ID order and next-ID metadata; public lists retain their order', async t => {
  const calls = [];
  t.mock.method(Tour, 'find', () => ({
    sort(order) { calls.push(order); return this; },
    collation(options) { assert.equal(options.numericOrdering, true); return this; },
    limit: async () => [],
  }));
  t.mock.method(ids, 'previewNextTourId', async () => 'TOUR051');
  const admin = response();
  await controller.listTours({ baseUrl: '/api/admin/tours', query: {} }, admin);
  assert.deepEqual(calls[0], { tourId: 1 });
  assert.equal(admin.body.data.nextTourId, 'TOUR051');
  const publicRes = response();
  await controller.listTours({ baseUrl: '/api/tours', query: {} }, publicRes);
  assert.deepEqual(calls[1], { createdAt: -1 });
  assert.equal(publicRes.body.data.nextTourId, undefined);
});
