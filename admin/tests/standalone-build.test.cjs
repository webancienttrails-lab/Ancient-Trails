const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(filename) : /\.tsx?$/.test(entry.name) ? [filename] : [];
  });
}

test('admin source imports resolve without sibling applications in the deployment context', () => {
  for (const directory of ['app', 'components', 'lib']) {
    for (const filename of sourceFiles(path.join(root, directory))) {
      const imports = ts.preProcessFile(fs.readFileSync(filename, 'utf8'), true, true).importedFiles;
      for (const { fileName: specifier } of imports) {
        if (!specifier.startsWith('.') && !specifier.startsWith('@/')) continue;
        const target = specifier.startsWith('@/')
          ? path.resolve(root, specifier.slice(2))
          : path.resolve(path.dirname(filename), specifier);
        const relative = path.relative(root, target);
        assert.ok(relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative),
          `${path.relative(root, filename)} imports outside admin: ${specifier}`);
        assert.ok(['', '.ts', '.tsx', '.js', '.json', '/index.ts', '/index.tsx'].some(extension =>
          fs.existsSync(target + extension) && fs.statSync(target + extension).isFile()),
        `${path.relative(root, filename)} has a missing local import: ${specifier}`);
      }
    }
  }
});

test('admin build root and static export remain inside the admin application', () => {
  const source = fs.readFileSync(path.join(root, 'next.config.ts'), 'utf8');
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
  } }).outputText, { module, exports: module.exports, require, __dirname: root });
  assert.equal(module.exports.default.turbopack.root, root);
  assert.equal(module.exports.default.output, 'export');
});

test('all existing admin font families are bundled locally with their licenses', () => {
  const filename = path.join(root, 'app/layout.tsx');
  const source = fs.readFileSync(filename, 'utf8');
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = ts.preProcessFile(source, true, true).importedFiles.map(item => item.fileName);
  assert.ok(imports.includes('next/font/local'));
  assert.ok(!imports.includes('next/font/google'));
  const variables = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'localFont') {
      const options = vm.runInNewContext('(' + node.arguments[0].getText(ast) + ')');
      variables.push(options.variable);
      for (const src of typeof options.src === 'string' ? [options.src] : options.src.map(item => item.path)) {
        const font = fs.readFileSync(path.resolve(path.dirname(filename), src));
        assert.equal(font.readUInt32BE(0), 0x00010000, `${src} must be a valid bundled TrueType font`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.deepEqual(variables.sort(), ['--font-montserrat', '--font-playfair-display', '--font-poppins']);
  for (const family of ['Montserrat', 'PlayfairDisplay', 'Poppins']) {
    assert.match(fs.readFileSync(path.join(root, `app/fonts/${family}-LICENSE.txt`), 'utf8'), /SIL OPEN FONT LICENSE/i);
  }
});

test('the admin voucher renderer creates a PDF using only admin dependencies', async () => {
  const Module = require('node:module');
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const loaded = new Module(filename, module);
    cache.set(filename, loaded);
    const externalRequire = Module.createRequire(filename);
    loaded.require = specifier => specifier.startsWith('.')
      ? load(path.resolve(path.dirname(filename), specifier) + '.ts')
      : externalRequire(specifier);
    loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    } }).outputText, filename);
    return loaded.exports;
  }
  const voucher = load(path.join(root, 'lib/booking-voucher.ts'));
  const booking = {
    booking: {
      id: 'test-booking', bookingReference: 'AT-TEST', tourId: 'HERITAGE',
      guestDetails: [], travellers: [], totalGuest: 1, adultCount: 1,
      grandTotal: 50000, amountPaid: 50000, balanceAmount: 0,
      pricingSnapshot: { departureDate: '2027-01-10', returnDate: '2027-01-12' },
    },
    tour: { tourName: 'Heritage Tour', durationDn: '3D/2N' },
  };
  const content = voucher.getDefaultBookingVoucherContent(booking);
  content.specialInstructions = 'Saved booking instructions';
  const pdf = await voucher.createBookingVoucherPdf(booking, {
    content, voucherNumber: 'AT-VOUCHER-TEST',
  });
  const output = pdf.output();
  assert.ok(output.startsWith('%PDF-'));
  assert.ok(output.includes('AT-VOUCHER-TEST'));
  assert.ok(output.includes('Saved booking instructions'));
  assert.ok(pdf.getNumberOfPages() >= 1);
});
