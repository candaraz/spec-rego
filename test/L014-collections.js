// L014-collections: Array, object and set terms: `[…]`, `{k: v}`, `{a, b}`, `set()`, any value as a key,
// their elements evaluated. Expected outcomes are OPA v1.23.0's, each checked against the oracle.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, ...extra });

test('an array keeps source order and evaluates its elements', () => {
  assert.equal(run('data.test.p', { modules: ['package test\np := [1, 2, 3]\n'] }), '[{"expressions":[{"text":"data.test.p","value":[1,2,3]}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := [1 + 2, 2 * 3]\n'] }), '[{"expressions":[{"text":"data.test.p","value":[3,6]}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := []\n'] }), '[{"expressions":[{"text":"data.test.p","value":[]}]}]');
});

test('an object keeps the first key spelling with the last value', () => {
  assert.equal(run('data.test.p', { modules: ['package test\np := {1: "b", 1.0: "a"}\n'] }), '[{"expressions":[{"text":"data.test.p","value":{"1":"a"}}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := {1.0: "a", 1: "b"}\n'] }), '[{"expressions":[{"text":"data.test.p","value":{"1.0":"b"}}]}]');
  assert.equal(
    run('data.test.p', { modules: ['package test\np := {input.x: 1, 1: 2}\n'], input: '{"x": 1}' }),
    '[{"expressions":[{"text":"data.test.p","value":{"1":1}}]}]',
  );
  assert.equal(run('data.test.p', { modules: ['package test\np := {"a": [1, {"b": 2}], "c": {3, 4}}\n'] }), '[{"expressions":[{"text":"data.test.p","value":{"a":[1,{"b":2}],"c":[3,4]}}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := {}\n'] }), '[{"expressions":[{"text":"data.test.p","value":{}}]}]');
});

test('a set dedups equal values and holds composites', () => {
  assert.equal(run('data.test.p', { modules: ['package test\np := {1, 1.0}\n'] }), '[{"expressions":[{"text":"data.test.p","value":[1]}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := {[1, 2], [1, 2]}\n'] }), '[{"expressions":[{"text":"data.test.p","value":[[1,2]]}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := {{1, 2}, {2, 3}}\n'] }), '[{"expressions":[{"text":"data.test.p","value":[[1,2],[2,3]]}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := {{1}, {2}}\n'] }), '[{"expressions":[{"text":"data.test.p","value":[[1],[2]]}]}]');
  assert.equal(run('data.test.p', { modules: ['package test\np := set()\n'] }), '[{"expressions":[{"text":"data.test.p","value":[]}]}]');
});

test('a set of composites answers in term order', () => {
  assert.equal(
    run('data.test.p', { modules: ['package test\np := {[1, 2], [1, 3], {"foo": "bar"}, {1, 2}, [2, 7], [[1, 1], 4]}\n'] }),
    '[{"expressions":[{"text":"data.test.p","value":[[1,2],[1,3],[2,7],[[1,1],4],{"foo":"bar"},[1,2]]}]}]',
  );
  assert.equal(
    run('data.test.p', { modules: ['package test\np := {2, "b", [1], {"k": 1}, {3}}\n'] }),
    '[{"expressions":[{"text":"data.test.p","value":[2,"b",[1],{"k":1},[3]]}]}]',
  );
  assert.equal(
    run('data.test.p', { modules: ['package test\np := {x, 1} if { x := 2 }\n'] }),
    '[{"expressions":[{"text":"data.test.p","value":[1,2]}]}]',
  );
});
