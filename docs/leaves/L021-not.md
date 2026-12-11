# L021-not — negation: `not expr`, undefined as true

Negation (`not expr`) is parsed and evaluated by `src/lang/not.js`, which replaces the stub whole:
the parser delegates the inner literal to the core's literal parser and marks it negated, and the
evaluator intercepts the core's `Not` literal dispatch with a fixed negation that replaces the core's
buggy `evalNot` (which refused every negated `Call` and every negated `false` scalar outright, so
`not true = false` and `not x = 2` never held).

## Semantics

- `not expr` holds when the inner expression is undefined, fails when it holds, and lets an error
  inside it propagate (`not count(1)` is a rego_type_error, `not data.missing = count(1)` too).
- "Undefined" is not one thing, and the rule was measured probe by probe against OPA v1.23.0:
  - An inner expression undefined because a ref or variable it reads is undefined makes `not` hold
    (`not data.missing`, `not x = 2` with x bound to 1, `not input.a` with a false, `not data.missing = 1`).
  - An undefined that comes from a non-unification call whose argument is undefined poisons the whole
    query instead (`not count(data.missing)`, `not data.missing != 1`, `not data.missing > 1`,
    `not is_number(data.missing)`, `not abs(data.missing) = 1`, `not plus(data.missing, 1) = 2`,
    `not [data.missing]`, `not {"a": data.missing}` are all undefined, not true).
  - The unification family (`=`, `==`, `:=`) is the exception: it treats a directly undefined ref or
    variable argument as false, so `not` holds — but only directly: a nested undefined call inside it
    still poisons (`not 1/0 = 1` and `not equal(abs(data.missing), 1)` are undefined), as does a
    composite containing an undefined element (`not [data.missing] = [1]` is undefined).
- `not { body }` and `not (a or b)` need `import future.keywords`, which is L016-imports' (unlanded), so
  without it a `{` after `not` reads as a set term, the way OPA parses it; `not not x` is a parse error
  ("unexpected not keyword") in OPA, so the parser refuses it here too.
- `import future.keywords.not` changes how far `not` scopes over `==` in OPA
  (`not input.x + input.y == input.z` holds with the import, is undefined without it); the tree's own
  parser already carries that distinction, and this leaf inherits it through the delegated parse.

## What was verified

- The 14 public examples through `tools/run.mjs`: 12 match their expected outcome (including ex4,
  `not true = false`, which the core's bug failed). The other two need unlanded leaves and cannot be
  cases of this leaf: ex12 needs L011-functions, L016-imports and L031-safety (a variable bound by a
  later literal inside `not`), ex13 needs L016-imports and L019-virtual-docs (`not { body }`,
  `not (a or b)`).
- 37 OPA probes through the tree's `rego()` (6 tests, 37 assertions in `test/L021-not.js`, plus the
  division probes below): 34 match OPA. The 3 mismatches are all division by zero (`not 1/0`,
  `not 1/0 = 1`, `not data.missing = 1/0`), where the tree's own `div` builtin throws
  eval_builtin_error and OPA yields undefined — a shared-core gap outside this leaf's files.
- The full public `examples/` suite (2,172 cases) through `tools/run.mjs`, diffed against the head:
  15 cases change, 8 newly match their expected outcome (L021-not.ex4, L023-in.ex16,
  L029-with-docs.ex18, L038-arith.ex10, L038-arith.ex34, L057-trim.ex14, L057-trim.ex3,
  L057-trim.ex6), 7 change from a wrong empty result to a not-implemented error (other leaves'
  cases whose inner call is an unlanded builtin — round, to_number, min/max, concat, units — which
  negation now actually evaluates instead of skipping), and none regresses: no case that matched
  its expected outcome at the head stops matching.
- The repo test suite: 17/17 pass (11 pre-existing, 6 new in `test/L021-not.js`).
- The gate's ESLint, dependency-cruiser and duplication checks run locally with the real
  `tools/gate/` configs: 0 errors, 0 violations, 0 duplicated lines.

## Known limits

- No end-to-end run of the landed pipeline is possible locally: the G01 pipeline code is not in the
  public repository, so the desk check is the first true end-to-end run.
- Division by zero inside `not` throws the core's eval_builtin_error instead of yielding undefined
  the way OPA does; the `div` builtin is outside this leaf's files, so this leaf does not work
  around it.
- A variable bound only by a later literal in the same body, read inside `not`, is still reported
  unsafe by the core's safety check (L031-safety's area); OPA's safety analysis allows it.
