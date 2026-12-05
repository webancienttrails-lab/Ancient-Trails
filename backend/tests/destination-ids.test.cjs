const test = require('node:test');
const assert = require('node:assert/strict');
const { Destination } = require('../dist/models/destination.model');
const { TourIdCounter: Counter } = require('../dist/models/tourIdCounter.model');
const api = require('../dist/controllers/destination.controller');

function setup(t, records = [], initial = 0) {
  let counter = initial;
  const orders = [];
  t.mock.method(Destination, 'find', () => ({
    select() { return this; }, lean() { return this; }, async *cursor() { yield* records; },
    sort(order) { orders.push(order); return this; },
    collation(options) { assert.equal(options.numericOrdering, true); return this; }, limit: async () => [],
  }));
  t.mock.method(Counter, 'findById', key => {
    assert.equal(key, 'Destination'); return { lean: async () => ({ value: counter }) };
  });
  t.mock.method(Counter, 'updateOne', async (filter, update) => {
    assert.equal(filter._id, 'Destination'); counter = Math.max(counter, update.$max.value);
  });
  t.mock.method(Counter, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter._id, 'Destination'); counter += update.$inc.value; return { value: counter };
  });
  return { orders, get counter() { return counter; } };
}
const body = { destinationName: 'Heritage City', destinationType: 'Domestic', countryRegion: 'India' };
const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.body = value; } });

test('destination sequence includes legacy formats beyond list limits and preview does not consume IDs', async t => {
  const records = Array.from({ length: 250 }, (_, n) => ({ destinationId: `DEST${n + 1}` }));
  records.push({ destinationId: 'AT-DEST-299' }, { destinationId: 'DST-300' }, { destinationId: 'HAMPI' });
  const f = setup(t, records);
  assert.equal(await api.previewNextDestinationId(), 'DEST301');
  assert.equal(f.counter, 0);
  assert.equal(await api.allocateDestinationId(), 'DEST301');
  assert.equal(await api.allocateDestinationId(), 'DEST302');
});

test('concurrent destination allocations are distinct and consecutive; deleted IDs are not reused', async t => {
  setup(t);
  const result = await Promise.all(Array.from({ length: 20 }, () => api.allocateDestinationId()));
  assert.equal(new Set(result).size, 20);
  assert.equal(result[0], 'DEST001'); assert.equal(result[19], 'DEST020');
  assert.equal(await api.previewNextDestinationId(), 'DEST021');
});

test('counter initialization retries a concurrent insert and formatting expands past 999', async t => {
  setup(t, [], 999);
  let attempts = 0;
  t.mock.method(Counter, 'updateOne', async () => { if (++attempts === 1) throw { code: 11000 }; });
  assert.equal(await api.allocateDestinationId(), 'DEST1000'); assert.equal(attempts, 2);
  t.mock.method(Counter, 'updateOne', async () => { throw new Error('Database unavailable'); });
  await assert.rejects(api.allocateDestinationId(), /Database unavailable/);
});

test('creation uses server IDs even if the client omits or supplies an ID', async t => {
  setup(t);
  t.mock.method(Destination, 'create', async payload => new Destination(payload));
  for (const [index, destinationId] of [undefined, 'MANUAL-999'].entries()) {
    const res = response(); await api.createDestination({ body: { ...body, destinationId } }, res);
    assert.equal(res.code, 201); assert.equal(res.body.data.destination.destinationId, `DEST00${index + 1}`);
  }
});

test('updates reject ID tampering and preserve legacy IDs and quote data', async t => {
  const existing = new Destination({ ...body, destinationId: 'AT-RAJ-001', fact: 'Existing quote' });
  t.mock.method(Destination, 'findById', async () => existing);
  const update = t.mock.method(Destination, 'findByIdAndUpdate', async (_, payload) => {
    assert.equal(payload.destinationId, existing.destinationId); return existing;
  });
  const request = destinationId => ({ params: { id: existing.id }, body: { ...body, destinationId, fact: existing.fact } });
  await assert.rejects(api.updateDestination(request('DEST999'), response()), /cannot be changed/);
  assert.equal(update.mock.callCount(), 0);
  for (const id of [undefined, existing.destinationId]) await api.updateDestination(request(id), response());
  assert.equal(update.mock.callCount(), 2);
  existing.isNew = false; existing.destinationId = 'DEST999'; assert.equal(existing.destinationId, 'AT-RAJ-001');
});

test('admin list sorts by numeric destination ID and includes a preview; public ordering stays unchanged', async t => {
  const f = setup(t);
  const admin = response(); await api.listDestinations({ baseUrl: '/api/admin/destinations', query: {} }, admin);
  assert.deepEqual(f.orders[0], { destinationId: 1 }); assert.equal(admin.body.data.nextDestinationId, 'DEST001');
  const publicRes = response(); await api.listDestinations({ baseUrl: '/api/destinations', query: {} }, publicRes);
  assert.deepEqual(f.orders[1], { createdAt: -1 }); assert.equal(publicRes.body.data.nextDestinationId, undefined);
});
