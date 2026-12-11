// L021-not: Negation: `not expr`, undefined as true (DESIGN.md "Leaves"). Expected outcomes are
// OPA v1.23.0's, probed one by one against the oracle; the division-by-zero probes are not here
// because the tree's own `div` throws eval_builtin_error where OPA yields undefined (a shared-core
// gap outside this leaf, see docs/leaves/L021-not.md).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, input: '{}', ...extra });

function throws(query, name, code, message, extra = {}) {
  assert.throws(() => rego({ query, input: '{}', ...extra }), (err) => {
    assert.deepEqual([err.name, err.code, err.message], [name, code, message]);
    return true;
  });
}

test('undefined as true: negation of false, of missing refs and of missing input', () => {
  assert.equal(run('not false'), '[{"expressions":[{"text":"not false","value":true}]}]');
  assert.equal(run('not true'), '[]');
  assert.equal(run('not 1'), '[]');
  assert.equal(run('not "x"'), '[]');
  assert.equal(run('not null'), '[]');
  assert.equal(run('not data.missing'), '[{"expressions":[{"text":"not data.missing","value":true}]}]');
  assert.equal(run('not data.x', { data: '{"x":false}' }), '[{"expressions":[{"text":"not data.x","value":true}]}]');
  assert.equal(run('not data.x', { data: '{"x":true}' }), '[]');
  assert.equal(run('not input.a', { input: '{"a":false}' }), '[{"expressions":[{"text":"not input.a","value":true}]}]');
  assert.equal(run('not input.a', { input: '{}' }), '[{"expressions":[{"text":"not input.a","value":true}]}]');
  assert.equal(run('not input.a', { input: '{"a":true}' }), '[]');
  assert.equal(run('not input.missing'), '[{"expressions":[{"text":"not input.missing","value":true}]}]');
});

test('negation of a unification reads a directly undefined ref as false', () => {
  assert.equal(run('not true = false'), '[{"expressions":[{"text":"not true = false","value":true}]}]');
  assert.equal(run('not true = true'), '[]');
  assert.equal(run('not data.missing = 1'), '[{"expressions":[{"text":"not data.missing = 1","value":true}]}]');
  assert.equal(run('not data.missing = data.other'), '[{"expressions":[{"text":"not data.missing = data.other","value":true}]}]');
  assert.equal(run('not data.missing[0] = 1'), '[{"expressions":[{"text":"not data.missing[0] = 1","value":true}]}]');
  // The ex4 regression: the core used to yield nothing here because its evalNot refused any
  // negated Expr whose term was a Call.
  assert.equal(
    run('data.generated.p = x', { modules: ['package generated\n\np if {\n\tnot true = false\n}\n'] }),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.generated.p = x","value":true}]}]',
  );
  assert.equal(
    run('data.generated.p = x', { modules: ['package generated\n\np if {\n\tnot true = true\n}\n'] }),
    '[]',
  );
});

test('an undefined argument poisons every other call and every composite', () => {
  assert.equal(run('not count(data.missing)'), '[]');
  assert.equal(run('not data.missing != 1'), '[]');
  assert.equal(run('not is_number(data.missing)'), '[]');
  assert.equal(run('not abs(data.missing) = 1'), '[]');
  assert.equal(run('not plus(data.missing, 1) = 2'), '[]');
  assert.equal(run('not [data.missing]'), '[]');
  assert.equal(run('not {"a": data.missing}'), '[]');
  assert.equal(run('not [data.missing] = [1]'), '[]');
  assert.equal(run('not equal(abs(data.missing), 1)'), '[]');
  assert.equal(run('not count({[1,2]})'), '[]');
});

test('an error inside not propagates', () => {
  throws('not count(1)', 'RegoError', 'rego_type_error', 'count: invalid argument(s)');
  throws('not data.missing = count(1)', 'RegoError', 'rego_type_error', 'count: invalid argument(s)');
});

test('double negation is a parse error and unsafe vars stay unsafe', () => {
  throws('not not input.a', 'RegoError', 'rego_parse_error', 'unexpected not keyword', { input: '{"a":true}' });
  throws('not _ = 1', 'RegoError', 'rego_unsafe_var_error', 'var _ is unsafe');
  throws('not x = 2', 'RegoError', 'rego_unsafe_var_error', 'var x is unsafe');
});

test('a brace after not reads as a set term, the way OPA parses it without future.keywords', () => {
  assert.equal(run('not {1, 2}'), '[]');
  assert.equal(run('not {input.a}', { input: '{"a":true}' }), '[]');
  assert.equal(run('not {[1,2]}'), '[]');
});

test('negated body: enabled by future.keywords.not, rego.v2, and the bare wildcard', () => {
  const bodyFalse = (imp) => ['package t\n' + imp + '\np if { not { false } }\n'];
  for (const imp of ['import future.keywords.not', 'import rego.v2', 'import future.keywords']) {
    assert.equal(
      run('data.t.p = x', { modules: bodyFalse(imp) }),
      '[{"bindings":{"x":true},"expressions":[{"text":"data.t.p = x","value":true}]}]',
    );
  }
  const both = (input) => run('data.t.p = x', {
    input,
    modules: ['package t\nimport rego.v2\np if { not { input.a; input.b } }\n'],
  });
  assert.equal(both('{"a":true,"b":true}'), '[]');
  assert.equal(
    both('{"a":true,"b":false}'),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.t.p = x","value":true}]}]',
  );
});

test('negated body: nesting, rule-head position, and locals bound inside it', () => {
  // Nested: the inner `not { false }` holds, so the outer body holds, so the outer `not` fails.
  assert.equal(
    run('data.t.p = x', { modules: ['package t\nimport future.keywords.not\np if { not { not { false } } }\n'] }),
    '[]',
  );
  // `p if not { false }`: the rule body itself is the negated body.
  assert.equal(
    run('data.negation.p = x', { modules: ['package negation\n\nimport future.keywords.not\n\np if not {\n  false\n}\n'] }),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.negation.p = x","value":true}]}]',
  );
  // A variable bound inside the negated body is local to it: the body holds, so `not` fails.
  assert.equal(
    run('data.t.p = x', { modules: ['package t\nimport future.keywords.not\np if { not { x = 1 } }\n'] }),
    '[]',
  );
  // `:=` inside the negated body is scoped there too: the body is undefined, so `not` holds.
  assert.equal(
    run('data.t.p = x', { modules: ['package t\nimport future.keywords.not\np if { not { x := 1\n x == 2 } }\n'] }),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.t.p = x","value":true}]}]',
  );
  // ex141: `a` bound outside, `:=` inside the negated body shadows it locally.
  assert.equal(
    run('data.negation.p = x', { modules: ['package negation\n\nimport future.keywords.not\n\np if {\n  a = 2\n  not {\n    a := 1\n    a == 3\n  }\n  a == 2\n}\n'] }),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.negation.p = x","value":true}]}]',
  );
});

test('negated body: poison and errors inside behave as they do for not expr', () => {
  // An undefined argument poisons the call inside the body: the body is undefined in the
  // poisoning way, so `not` does not hold.
  assert.equal(
    run('data.t.p = x', { modules: ['package t\nimport future.keywords.not\np if { not { x = count(data.missing) } }\n'] }),
    '[]',
  );
  // An error inside the body propagates out of the negation.
  throws('data.t.p = x', 'RegoError', 'rego_type_error', 'count: invalid argument(s)', {
    modules: ['package t\nimport future.keywords.not\np if { not { x = count(1) } }\n'],
  });
});

test('negated body: an empty body and set-shaped content are parse errors when enabled', () => {
  throws('data.t.p = x', 'RegoError', 'rego_parse_error', 'found empty body', {
    modules: ['package t\nimport future.keywords.not\np if { not {} }\n'],
  });
  throws('data.t.p = x', 'RegoError', 'rego_parse_error', 'expected ";" or newline between expressions', {
    modules: ['package t\nimport future.keywords.not\np if { not {1, 2} }\n'],
  });
});
