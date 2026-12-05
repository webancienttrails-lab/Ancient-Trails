const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const source = fs.readFileSync(path.join(__dirname, '../app/tours/page.tsx'), 'utf8');
const ast = ts.createSourceFile('tours.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ['createDeparturePayload', 'TourDepartureTable', 'DepartureFormDialog'];
const parts = [], globals = { require, cn: (...items) => items.filter(Boolean).join(' '),
  formatDate: value => value || '-', formatCurrency: String, formatEnumLabel: String };
function visit(node) {
  if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) parts.push(node.getText(ast));
  if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'emptyDepartureForm') parts.push('const ' + node.getText(ast) + ';');
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const name = node.tagName.getText(ast);
    if (/^[A-Z]/.test(name)) globals[name] = ({ children }) => React.createElement('div', null, children);
  }
  ts.forEachChild(node, visit);
}
visit(ast);
globals.FormField = ({ label, children }) => React.createElement('label', null, label, children);
globals.DatePicker = () => null;
const moduleObject = { exports: {} };
vm.runInNewContext(ts.transpileModule(parts.join('\n') + '\nmodule.exports = {createDeparturePayload, TourDepartureTable, DepartureFormDialog, emptyDepartureForm};', {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText, { ...globals, module: moduleObject, exports: moduleObject.exports });
const api = moduleObject.exports;

test('customised payloads omit seat inventory; regular payloads retain it', () => {
  const form = { ...api.emptyDepartureForm, totalSeats: '25', seatsAvailable: '12' };
  const custom = api.createDeparturePayload(form, true);
  assert.equal(Object.hasOwn(custom, 'totalSeats'), false);
  assert.equal(Object.hasOwn(custom, 'seatsAvailable'), false);
  assert.equal(api.createDeparturePayload(form).seatsAvailable, 12);
});

test('customised departure forms hide seat fields while regular forms retain their current controls', () => {
  const props = { form: api.emptyDepartureForm, errors: {}, isOpen: true, mode: 'add', tours: [], onUpdate() {}, onClose() {}, onSubmit() {} };
  const render = isCustomise => renderToStaticMarkup(React.createElement(api.DepartureFormDialog, { ...props, isCustomise }));
  assert.equal(render(true).includes('Total Seats'), false);
  assert.equal(render(true).includes('Seats Available'), false);
  assert.ok(render(false).includes('Total Seats'));
  assert.ok(render(false).includes('Seats Available'));
});

test('customised departure tables omit the Seats column without changing regular tables', () => {
  const props = { departures: [], selectedDepartureIds: [], totalCount: 0, tourNameById: new Map(), onToggleAllSelection() {} };
  const render = isCustomise => renderToStaticMarkup(React.createElement(api.TourDepartureTable, { ...props, isCustomise }));
  assert.equal(render(true).includes('>Seats</th>'), false);
  assert.ok(render(false).includes('>Seats</th>'));
  assert.ok(render(true).includes('colSpan="8"'));
});
