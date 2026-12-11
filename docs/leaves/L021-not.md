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
- `not { body }` is a negated body — the body as a conjunction, negated — only when the module imports
  `future.keywords`, `future.keywords.not`, or `rego.v2`; without one of those a `{` after `not` reads as
  a set term, the way OPA parses it (`not { false }` is undefined, `not { input.a; input.b }` a parse
  error). The parser represents it as a negated `And` node (left: the body, right: empty), the same
  shape the `Not` node evaluator already used for a body, so every stage that walks And/Or bodies and
  the evaluator's poison analysis handle it with no new node kind. An empty body is a parse error
  ("found empty body"), the way OPA refuses it. Variables bound inside the negated body are local to
  it (`not { x = 1 }` holds the body, `not { x := 1; x == 2 }` is scoped there); errors inside the body
  propagate and undefined arguments poison, exactly as for `not expr`. `not (a or b)` still needs
  L037-logic-ops' `and`/`or`. `not not x` is a parse error ("unexpected not keyword") in OPA, so the
  parser refuses it here too.
- `import future.keywords.not` changes how far `not` scopes over `==` in OPA
  (`not input.x + input.y == input.z` holds with the import, is undefined without it); the tree's own
  parser already carries that distinction, and this leaf inherits it through the delegated parse.

## What was verified

- The 14 public examples through `tools/run.mjs`: 12 match their expected outcome (including ex4,
  `not true = false`, which the core's bug failed). The other two need unlanded leaves: ex12 needs
  L031-safety (a variable bound by a later literal inside `not`; the earlier claim that it also needs
  L016 was wrong — it fails identically with the import removed), ex13 needs L037-logic-ops alone
  (its `p` rule, the `not { body }` part, now passes on its own; `q` uses `and` and `r` uses `or`).
- The 20 public `not {}` cases (1 in L021-not.json, 19 in L037-logic-ops.json) through
  `tools/run.mjs`: 7 now match their expected outcome (L037-logic-ops.ex138–ex144, including nested
  negated bodies and `some … in` inside a negated body). The other 13 are blocked on
  L037-logic-ops' unlanded `and`/`or` (12 cases use one of them inside the negated body; ex13's `q`
  and `r` do too) — all 13 fail with the identical rego_parse_error record on the pristine head, so
  no case changed for the worse.
- Extra OPA probes for negated bodies, each measured against OPA v1.23.0: `not { data.missing }`,
  `not { data.missing = 1 }`, `not { some x in [1, 2, 3]; x == 2 }` / `x == 5`, `not { input.a } with
  input as …`, nested `not { not { input.a } }` — all match OPA. The `and`/`or` probes (`not {
  input.a and input.b }`, `not { input.a or input.b }`) match OPA only in the oracle (tt → undefined,
  tf → true, ff → true); the tree cannot run them until L037 lands.
- 49 assertions in `test/L021-not.js` (10 tests), all matching OPA v1.23.0, plus the 3 division-by-zero
  probes below, which do not: `not 1/0`, `not 1/0 = 1`, `not data.missing = 1/0`, where the tree's own
  `div` builtin throws eval_builtin_error and OPA yields undefined — a shared-core gap outside this
  leaf's files.
- The full public `examples/` suite (2,172 cases) through `tools/run.mjs`, diffed against the L021
  branch baseline (commit `3c4f492`): exactly 7 cases change, all newly matching their expected
  outcome (L037-logic-ops.ex138–ex144), 0 regressions. Diffed against the pristine head, 22 cases
  change: the 15 from the original L021 work (8 newly matching, 7 from a wrong empty result to a
  not-implemented error for other leaves' unlanded builtins) plus these 7.
- The repo test suite: 37/37 pass (27 pre-existing, 10 in `test/L021-not.js`, 4 of them new for the
  negated-body form).
- The gate's ESLint, dependency-cruiser and duplication checks run locally with the real
  `tools/gate/` configs: `ok: true`, ESLint 0 errors / 0 warnings, dependency-cruiser 144 modules /
  0 violations, duplication 0 of 193 new lines. (The first version of the import gate failed the
  gate on complexity 23 > 20; it was restructured around a small token matcher and re-verified
  byte-identical on the 20-case set and the full suite.)

## Known limits

- No end-to-end run of the landed pipeline is possible locally: the G01 pipeline code is not in the
  public repository, so the desk check is the first true end-to-end run.
- Division by zero inside `not` throws the core's eval_builtin_error instead of yielding undefined
  the way OPA does; the `div` builtin is outside this leaf's files, so this leaf does not work
  around it.
- A variable bound only by a later literal in the same body, read inside `not`, is still reported
  unsafe by the core's safety check (L031-safety's area); OPA's safety analysis allows it.
- A variable used inside `not { body }` but bound nowhere is NOT reported unsafe by this tree,
  where OPA raises rego_unsafe_var_error (`not { x == 1 }` with x nowhere: OPA errors, this tree
  returns true). The safety check (`src/compiler/modules/safety.js`, L004-modules, landed G01 core)
  only analyses negated `Expr` literals; a negated `And` body needs a case there, which is outside
  this leaf's owned paths — the same pre-existing gap covers negated `and`/`or` groupings. No public
  case exercises it (every variable in the 20 `not {}` cases is bound outside or inside the body).
- The import gate for the body form is read off the token stream in `src/lang/not.js` because the
  parser core records only `and`/`or` in `p.logic`; the cleaner home would be the parser recording
  keyword imports (L003-parser), which this leaf does not own.
