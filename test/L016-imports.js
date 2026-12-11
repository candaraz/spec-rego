// L016-imports: `import data.…` and `import input.…`, with and without `as`, the no-op imports
// (`rego.v1`, `future.keywords.*`), their compile errors. Expected outcomes are OPA v1.23.0's,
// each probed against the `opa` binary before it was written here.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const input = '{"foo": 7, "a": [1, 2], "s": "x"}';

function run(modules, query, extra = {}) {
  return rego({ modules, query, input, ...extra });
}

function expectError(fn, code, message) {
  assert.throws(fn, (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', code, message]);
    return true;
  });
}

function compileError(modules, message) {
  expectError(() => run(modules, 'data.test.p'), 'rego_compile_error', message);
}

function parseError(modules, message) {
  expectError(() => run(modules, 'data.test.p'), 'rego_parse_error', message);
}

test('an input alias resolves to its input ref, with and without as', () => {
  assert.equal(
    run(['package test\nimport input.foo as bar\n\np := bar\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":7}]}]',
  );
  assert.equal(
    run(['package test\nimport input.foo\n\np := foo\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":7}]}]',
  );
  assert.equal(
    run(['package test\nimport input.a as xs\n\np := xs[1]\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":2}]}]',
  );
});

test('an input alias resolves inside a ref path and as a call argument', () => {
  assert.equal(
    run(
      ['package test\nimport input.foo as bar\n\np if {\n  bar == 7\n}\n'],
      'data.test.p',
    ),
    '[{"expressions":[{"text":"data.test.p","value":true}]}]',
  );
  assert.equal(
    run(['package test\nimport input.a as xs\n\np := count(xs)\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":2}]}]',
  );
});

test('a locally bound name wins over an import alias', () => {
  assert.equal(
    run(
      ['package test\nimport data.foo as bar\n\np if {\n  bar := 5\n  bar == 5\n}\n'],
      'data.test.p',
    ),
    '[{"expressions":[{"text":"data.test.p","value":true}]}]',
  );
});

test('a rule head named like an alias still defines the package rule', () => {
  assert.equal(
    run(['package test\nimport data.a.b as bar\n\nbar := 1\n'], 'data.test.bar'),
    '[{"expressions":[{"text":"data.test.bar","value":1}]}]',
  );
});

test('a duplicate alias is a compile error naming the first import', () => {
  compileError(
    ['package test\nimport data.a.b as x\nimport data.c.d as x\n\np := 1\n'],
    'import must not shadow import data.a.b as x',
  );
  compileError(
    ['package test\nimport data.a.b\nimport data.a.b\n\np := 1\n'],
    'import must not shadow import data.a.b',
  );
  compileError(
    ['package test\nimport input.a as x\nimport data.b as x\n\np := 1\n'],
    'import must not shadow import input.a as x',
  );
  compileError(
    ['package test\nimport data.a.b as x\nimport input.c.d as x\n\np := 1\n'],
    'import must not shadow import data.a.b as x',
  );
});

test('every duplicate alias is reported, in import order', () => {
  assert.throws(
    () =>
      run(
        [
          'package test\nimport data.a.b as x\nimport data.c.d as x\nimport data.e.f as y\nimport data.g.h as y\n\np := 1\n',
        ],
        'data.test.p',
      ),
    (err) => {
      assert.deepEqual(
        [err.name, err.code, err.message],
        ['RegoError', 'rego_compile_error', 'import must not shadow import data.a.b as x'],
      );
      assert.deepEqual(err.errors, [
        { code: 'rego_compile_error', message: 'import must not shadow import data.a.b as x' },
        { code: 'rego_compile_error', message: 'import must not shadow import data.e.f as y' },
      ]);
      return true;
    },
  );
});

test('a reserved alias is a parse error', () => {
  parseError(
    ['package test\nimport data.a.b as data\n\np := 1\n'],
    'unexpected import alias, must not be a reserved name, got: data',
  );
  parseError(
    ['package test\nimport data.a.b as input\n\np := 1\n'],
    'unexpected import alias, must not be a reserved name, got: input',
  );
});

test('an illegal future or rego import is a parse error; the legal ones pass', () => {
  parseError(['package test\nimport future\n\np := 1\n'], 'invalid import, must be `future.keywords`');
  parseError(
    ['package test\nimport future.foo\n\np := 1\n'],
    'invalid import, must be `future.keywords`',
  );
  parseError(
    ['package test\nimport future.keywords.foo\n\np := 1\n'],
    'unexpected keyword, must be one of [and contains every if in not or]',
  );
  parseError(
    ['package test\nimport rego\n\np := 1\n'],
    'invalid import `rego`, must be one of: `rego.v1`, `rego.v2`',
  );
  parseError(
    ['package test\nimport rego.v3\n\np := 1\n'],
    'invalid import `rego.v3`, must be one of: `rego.v1`, `rego.v2`',
  );
  assert.equal(
    run(['package test\nimport rego.v1\n\np := 1\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":1}]}]',
  );
  assert.equal(
    run(['package test\nimport future.keywords\n\np := 1\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":1}]}]',
  );
  assert.equal(
    run(['package test\nimport future.keywords.in\n\np := 1\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":1}]}]',
  );
});

test('a non-string import path segment is a parse error', () => {
  parseError(
    ['package test\nimport data.foo[0]\n\np := 1\n'],
    'unexpected number token: expecting string',
  );
  parseError(
    ['package test\nimport data.foo[x]\n\np := 1\n'],
    'unexpected var token: expecting string',
  );
  parseError(
    ['package test\nimport data.foo[true]\n\np := 1\n'],
    'unexpected boolean token: expecting string',
  );
});

test('the same path under two aliases, and a bare data import, are fine', () => {
  assert.equal(
    run(
      ['package test\nimport data.a.b as x\nimport data.a.b as y\n\np := 1\n'],
      'data.test.p',
    ),
    '[{"expressions":[{"text":"data.test.p","value":1}]}]',
  );
  assert.equal(
    run(['package test\nimport data\n\np := 1\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":1}]}]',
  );
  assert.equal(
    run(['package test\nimport input\n\np := 1\n'], 'data.test.p'),
    '[{"expressions":[{"text":"data.test.p","value":1}]}]',
  );
});
