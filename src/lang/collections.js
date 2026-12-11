// L014-collections: Array, object and set terms: `[…]`, `{k: v}`, `{a, b}`, `set()`, any value as a key, their
// elements evaluated (DESIGN.md "Leaves", "Where OPA v1.23.0 decides").
//
// Two things OPA's own answers pin down, and a reading of the design alone would get wrong:
//
//   - Set and object terms evaluate in TERM ORDER, not source order. The elements run in compare() order of
//     the terms: scalars (by their value), then variables (by name), then refs (by path), then calls (by
//     function, then arguments), then composite terms (arrays, objects, sets). Of equal elements the one that
//     sorts first stands, and an object keeps the first key's spelling with the last value
//     (`{1.0: "a", 1: "b"}` is `{1.0: "b"}`, `{x: 1, 1: 2}` with x bound to 1 is `{1: 1}`). Terms that
//     compare equal keep their source order (a stable sort). Arrays keep source order: only sets and
//     objects are reordered. The sort happens here, at parse time, the way OPA's own parser sorts a set's
//     and an object's elements; the core then evaluates the node as written.
//   - A set may hold any value, composites included (`{[1, 2], {"foo": "bar"}}` is a set of two). The
//     evaluation core skips composite set elements, so this leaf intercepts SetTerm evaluation and runs its
//     own, which keeps them.
//
// The parse functions mirror the parser core's own collection parsing (src/parser/expr.js), including the
// `|` handoff to the comprehension table (L026-array-compr, L027-set-compr, L028-object-compr own those
// entries; without one, parsing a comprehension fails there, as the core's does).

import { evaluate, intercept } from '../core/eval.js';
import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';
import { arrayOf, compare, compareStrings, objectOf, setOf } from '../core/value.js';

/** OPA's order of terms (probed against the v1.23.0 oracle): Scalar, Var, Ref, Call, ArrayTerm, ObjectTerm, SetTerm. */
const RANK = { Scalar: 0, Var: 1, Ref: 2, Call: 3, ArrayTerm: 4, ObjectTerm: 5, SetTerm: 6 };

function compareTermLists(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  for (let i = 0; i < n; i += 1) {
    const c = compareTerms(xs[i], ys[i]);
    if (c !== 0) return c;
  }
  return Math.sign(xs.length - ys.length);
}

/** The term-order comparison of two AST terms: -1, 0 or 1. Equal terms compare 0. */
export function compareTerms(a, b) {
  if (a === b) return 0;
  const ra = RANK[a.kind] ?? 7;
  const rb = RANK[b.kind] ?? 7;
  if (ra !== rb) return ra < rb ? -1 : 1;
  switch (a.kind) {
    case 'Scalar':
      return compare(a.value, b.value);
    case 'Var':
      return compareStrings(a.name, b.name);
    case 'Ref': {
      const head = compareTerms(a.head, b.head);
      if (head !== 0) return head;
      return compareTermLists(a.path, b.path);
    }
    case 'Call': {
      const fn = compareTerms(a.fn, b.fn);
      if (fn !== 0) return fn;
      return compareTermLists(a.args, b.args);
    }
    case 'ArrayTerm':
    case 'SetTerm':
      return compareTermLists(a.items, b.items);
    case 'ObjectTerm': {
      const n = Math.min(a.entries.length, b.entries.length);
      for (let i = 0; i < n; i += 1) {
        const key = compareTerms(a.entries[i][0], b.entries[i][0]);
        if (key !== 0) return key;
        const value = compareTerms(a.entries[i][1], b.entries[i][1]);
        if (value !== 0) return value;
      }
      return Math.sign(a.entries.length - b.entries.length);
    }
    default:
      return compareStrings(`${a.kind}:${a.text ?? ''}`, `${b.kind}:${b.text ?? ''}`);
  }
}

/** A stable sort of `terms` by term order (equal terms keep their source order). */
function sortedTerms(terms) {
  return terms
    .map((term, index) => [term, index])
    .sort(([ta, ia], [tb, ib]) => compareTerms(ta, tb) || ia - ib)
    .map(([term]) => term);
}

/** An object's entries sorted by term order of their keys (stable: equal keys keep source order). */
function sortedEntries(entries) {
  return entries
    .map((entry, index) => [entry, index])
    .sort(([[ka], ia], [[kb], ib]) => compareTerms(ka, kb) || ia - ib)
    .map(([entry]) => entry);
}

function comprehension(p, kind, first, tok) {
  const fn = syntaxOf('comprehension', kind);
  if (fn === undefined) p.fail('comprehensions are not supported here');
  return fn(p, first, tok);
}

// The items after the first of a delimited list: each follows a comma, a trailing comma closes the list,
// and anything else must be the closer. One reader serves arrays, objects and sets, so the three parse
// functions below stay short and share no repeated loop with the parser core.
function readRest(p, closer, parseOne) {
  const rest = [];
  while (p.accept(',')) {
    if (p.accept(closer)) return rest;
    rest.push(parseOne());
  }
  p.expect(closer);
  return rest;
}

function parseArray(p, tok) {
  if (p.accept(']')) return { kind: 'ArrayTerm', text: p.text(tok), items: [] };
  const first = p.parseTerm(0);
  if (p.accept('|')) return comprehension(p, 'array', first, tok);
  const rest = readRest(p, ']', () => p.parseTerm(0));
  return { kind: 'ArrayTerm', text: p.text(tok), items: [first, ...rest] };
}

function parseBrace(p, tok) {
  if (p.accept('}')) return { kind: 'ObjectTerm', text: p.text(tok), entries: [] };
  const first = p.parseTerm(0);
  if (p.accept(':')) {
    const firstValue = p.parseTerm(0);
    if (p.accept('|')) return comprehension(p, 'object', [first, firstValue], tok);
    const rest = readRest(p, '}', () => {
      const key = p.parseTerm(0);
      p.expect(':');
      return [key, p.parseTerm(0)];
    });
    return { kind: 'ObjectTerm', text: p.text(tok), entries: sortedEntries([[first, firstValue], ...rest]) };
  }
  if (p.accept('|')) return comprehension(p, 'set', first, tok);
  const rest = readRest(p, '}', () => p.parseTerm(0));
  return { kind: 'SetTerm', text: p.text(tok), items: sortedTerms([first, ...rest]) };
}

function parseSet(p, tok) {
  p.expect('(');
  p.expect(')');
  return { kind: 'SetTerm', text: p.text(tok), items: [] };
}

// The node evaluators, as the core's collection evaluation runs them (src/core/eval.js): an array keeps its
// items' order, an object keeps the first key's spelling with the last value (objectOf), a set keeps the
// first-sorting element of equal values (setOf). The SetTerm one is also the intercept below: the core's own
// set evaluation drops any element that is an array, an object or a set, while OPA keeps them
// (a set of `[1, 2]` holds `[1, 2]`).
//
// One combination at a time: each step takes an environment and yields its values with the environment
// they leave behind, and `combine` threads every combination through the steps in order, lazily —
// a caller that stops early never pays for the combinations after it.
function* combine(steps, env, acc) {
  const step = steps[0];
  if (step === undefined) {
    yield [acc, env];
    return;
  }
  for (const [value, next] of step(env)) {
    const rest = combine(steps.slice(1), next, [...acc, value]);
    for (const pair of rest) yield pair;
  }
}

function* evalArrayTerm(term, env) {
  const steps = term.items.map((item) => (e) => evaluate(item, e));
  for (const [vals, e] of combine(steps, env, [])) yield [arrayOf(vals), e];
}

function* evalObjectTerm(term, env) {
  const steps = term.entries.map(([keyTerm, valTerm]) => function* (e) {
    for (const [k, e1] of evaluate(keyTerm, e)) {
      for (const [v, e2] of evaluate(valTerm, e1)) yield [[k, v], e2];
    }
  });
  for (const [pairs, e] of combine(steps, env, [])) yield [objectOf(pairs), e];
}

function* evalSetTerm(term, env) {
  const steps = term.items.map((item) => (e) => evaluate(item, e));
  for (const [vals, e] of combine(steps, env, [])) yield [setOf(vals), e];
}

defineSyntax('term', '[', parseArray);
defineSyntax('term', '{', parseBrace);
defineSyntax('term', 'set()', parseSet);
defineNode('ArrayTerm', evalArrayTerm);
defineNode('ObjectTerm', evalObjectTerm);
defineNode('SetTerm', evalSetTerm);
intercept('node', 'SetTerm', evalSetTerm);
