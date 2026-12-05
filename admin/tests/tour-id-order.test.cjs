const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../app/tours/page.tsx'), 'utf8');
const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ['sortToursById', 'updateTourForm'];
const functions = [];
function visit(node) {
  if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) functions.push(node.getText(ast));
  ts.forEachChild(node, visit);
}
visit(ast);
const code = ts.transpileModule(functions.join('\n') + '\nmodule.exports = {sortToursById, updateTourForm};', {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

test('tour list sorts numeric IDs ascending without mutating the source or losing records', () => {
  const module = { exports: {} };
  vm.runInNewContext(code, { module });
  const tours = ['TOUR1000', 'TOUR010', 'TOUR002', 'TOUR001', 'TOUR099'].map(tourId => ({ tourId }));
  const sorted = module.exports.sortToursById(tours);
  assert.deepEqual(Array.from(sorted, tour => tour.tourId), ['TOUR001', 'TOUR002', 'TOUR010', 'TOUR099', 'TOUR1000']);
  assert.equal(tours[0].tourId, 'TOUR1000');
});

test('form updates preserve the assigned tour ID while allowing other tour changes', () => {
  let form = { tourId: 'TOUR012', tourName: 'Before' };
  const module = { exports: {} };
  vm.runInNewContext(code, { module, setTourForm: update => { form = update(form); } });
  module.exports.updateTourForm('tourId', 'TOUR999');
  assert.equal(form.tourId, 'TOUR012');
  module.exports.updateTourForm('tourName', 'After');
  assert.equal(form.tourName, 'After');
  assert.equal(form.tourId, 'TOUR012');
});
