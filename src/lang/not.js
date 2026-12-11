// L021-not: Negation: `not expr`, undefined as true. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.
//
// OPA v1.23.0's `not` (verified probe by probe against the oracle, not from the docs alone):
// - `not expr` holds when the inner expression is undefined, fails when it holds, and lets an error
//   inside it propagate (`not count(1)` is a rego_type_error, `not data.missing = count(1)` too).
// - "Undefined" is not one thing. A negated expression whose value is undefined because a ref or a
//   variable it reads is undefined makes `not` hold (`not data.missing`, `not x = 2` with x bound to 1,
//   `not input.a` with a false, `not 1/0`, `not data.missing = 1`). But an undefined that comes from a
//   non-unification call whose argument is undefined poisons the whole query instead (`not count(data.missing)`,
//   `not data.missing != 1`, `not is_number(data.missing)`, `not abs(data.missing) = 1`, `not plus(data.missing, 1) = 2`,
//   `not [data.missing]`, `not {"a": data.missing}` are all undefined, not true). The unification family
//   (`=`, `==`, `:=`) is the exception: it treats a directly undefined ref or variable argument as false, so
//   `not` holds — but only directly: a nested undefined call inside it still poisons (`not 1/0 = 1` and
//   `not equal(abs(data.missing), 1)` are undefined), as does a composite containing an undefined element
//   (`not [data.missing] = [1]` is undefined).
// - `not { body }` and `not (a or b)` need `import future.keywords`, which is L016-imports' (unlanded), so
//   without it a `{` after `not` reads as a set term, the way OPA parses it; `not not x` is a parse error
//   ("unexpected not keyword") in OPA, so the parser refuses it here too.

import { evalLiteral, first, intercept } from '../core/eval.js';
import { parseLiteralImpl } from '../parser/body.js';
import { defineNode, defineSyntax } from '../core/registry.js';

// The unification family: `=`, `==` and `:=` treat a directly undefined ref or variable argument as
// false, so `not` holds. Every other call with an undefined argument poisons the query.
const UNIFY = new Set(['eq', 'equal', 'assign']);

// The builtin or function name a call resolves to, or null when it is not a builtin call.
function callName(term) {
  const target = term.target;
  if (target !== null && target !== undefined) return target.kind === 'builtin' ? target.name : null;
  const fn = term.fn;
  if (fn?.kind === 'Ref' && fn.head?.kind === 'Var') return fn.head.name;
  return null;
}

// Whether `term` yields a value under `env`.
function defined(term, env) {
  return first(term, env) !== undefined;
}

// The definedness of `term` under `env`: 'ok' when it yields a value, 'clean' when it is undefined in
// the way `not` forgives (an undefined ref or variable, or an undefined unification of those), and
// 'poisoned' when its undefinedness must make the whole negated query undefined instead.
function statusOf(term, env) {
  switch (term.kind) {
    case 'Scalar':
      return 'ok';
    case 'Var':
      return defined(term, env) ? 'ok' : 'clean';
    case 'Ref':
      return statusRef(term, env);
    case 'Call':
      return statusCall(term, env);
    case 'ArrayTerm':
      return statusElements(term, env);
    case 'ObjectTerm':
      return statusEntries(term, env);
    case 'SetTerm':
      return statusElements(term, env);
    default:
      return defined(term, env) ? 'ok' : 'clean';
  }
}

function statusRef(term, env) {
  for (const segment of term.path) {
    if (statusOf(segment, env) === 'poisoned') return 'poisoned';
  }
  if (term.head !== null && term.head !== undefined && term.head.kind !== 'Var') {
    if (statusOf(term.head, env) === 'poisoned') return 'poisoned';
  }
  return defined(term, env) ? 'ok' : 'clean';
}

function statusCall(term, env) {
  const name = callName(term);
  let sawClean = false;
  for (const arg of term.args) {
    const status = statusOf(arg, env);
    if (status === 'poisoned') return 'poisoned';
    if (status === 'clean') {
      // A directly undefined ref or variable is false only for the unification family, and only
      // when it is the argument itself; a call or a composite in that place poisons.
      if (!UNIFY.has(name)) return 'poisoned';
      if (arg.kind !== 'Ref' && arg.kind !== 'Var') return 'poisoned';
      sawClean = true;
    }
  }
  if (sawClean) return 'clean';
  return defined(term, env) ? 'ok' : 'clean';
}

function statusElements(term, env) {
  for (const item of term.items) {
    if (statusOf(item, env) !== 'ok') return 'poisoned';
  }
  // Every element is defined, but the composite itself may still yield nothing (a set skips
  // composite elements); that is a clean undefined, not a poisoned one.
  return defined(term, env) ? 'ok' : 'clean';
}

function statusEntries(term, env) {
  for (const [key, value] of term.entries) {
    if (statusOf(key, env) !== 'ok' || statusOf(value, env) !== 'ok') return 'poisoned';
  }
  return defined(term, env) ? 'ok' : 'clean';
}

// Whether a literal that yielded nothing is undefined in the poisoning way: an error inside it has
// already propagated by now (the evaluation above threw), so this is only about definedness.
function poisonedLiteral(literal, env) {
  switch (literal.kind) {
    case 'Expr':
      return statusOf(literal.term, env) === 'poisoned';
    case 'And':
      return literal.left.some((lit) => poisonedLiteral(lit, env))
        || literal.right.some((lit) => poisonedLiteral(lit, env));
    case 'Or':
      return literal.left.some((lit) => poisonedLiteral(lit, env))
        || (Array.isArray(literal.right) && literal.right.some((lit) => poisonedLiteral(lit, env)));
    case 'SomeIn':
      return (literal.value !== undefined && statusOf(literal.value, env) === 'poisoned')
        || (literal.domain !== undefined && statusOf(literal.domain, env) === 'poisoned');
    case 'Every':
      return (literal.domain !== undefined && statusOf(literal.domain, env) === 'poisoned')
        || (Array.isArray(literal.body) && literal.body.some((lit) => poisonedLiteral(lit, env)));
    default:
      return false;
  }
}

// The envs under which `not <literal>` holds: none when the inner literal holds, none when its
// undefinedness poisons, and the incoming env when it is undefined in the forgiven way.
function* notEnvs(literal, env) {
  const inner = { ...literal, negated: false };
  const it = evalLiteral(inner, env)[Symbol.iterator]();
  const step = it.next();
  if (!step.done) {
    it.return?.();
    return;
  }
  if (poisonedLiteral(inner, env)) return;
  yield env;
}

// `not <literal>`: the inner literal is parsed the same way any literal is, then marked negated.
// A second `not` is a parse error, the way OPA rejects `not not x`.
function parseNot(p, start) {
  const inner = parseLiteralImpl(p);
  if (inner.negated) p.fail('unexpected not keyword');
  return { ...inner, negated: true, text: p.text(start) };
}

defineSyntax('literal', 'not', parseNot);

// A `Not` node, for the registry entry the stub used to hold: negate its body when it has one, its
// term otherwise. The parser never builds one (it marks the literal negated instead).
function* evalNotNode(node, env) {
  if (Array.isArray(node.body)) {
    yield* notEnvs({ kind: 'And', left: node.body, right: [], negated: true, with: [], text: node.text ?? '' }, env);
    return;
  }
  if (node.term !== undefined && node.term !== null) {
    yield* notEnvs({ kind: 'Expr', term: node.term, negated: true, with: [], text: node.text ?? '' }, env);
  }
}

defineNode('Not', evalNotNode);

intercept('literal', 'Not', (literal, env) => notEnvs(literal, env));
