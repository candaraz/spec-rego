# L014-collections — array, object and set terms

Array, object and set terms (`[…]`, `{k: v}`, `{a, b}`, `set()`), any value as a key, their elements
evaluated, are parsed and evaluated by `src/lang/collections.js`, which replaces the stub whole: the
parse functions share one delimited-list reader (including the `|` handoff to the comprehension table,
which L026-array-compr, L027-set-compr and L028-object-compr own), and the node evaluators combine one
step per element through the registry the way the core's collection evaluation runs them.

## Semantics

- Set and object terms evaluate in TERM ORDER, not source order: scalars (by value), then variables (by
  name), then refs (by path), then calls (by function, then arguments), then composite terms (arrays,
  objects, sets). Equal terms keep their source order (a stable sort). Arrays keep source order: only
  sets and objects are reordered. The sort happens at parse time, the way OPA's own parser sorts a set's
  and an object's elements.
- An object keeps the first key's spelling with the last value (`{1.0: "a", 1: "b"}` is `{1.0: "b"}`,
  `{x: 1, 1: 2}` with x bound to 1 is `{1: 1}`); a set keeps the first-sorting element of equal values
  (`{1, 1.0}` is `[1]`).
- A set may hold any value, composites included (`{[1, 2], {"foo": "bar"}}` is a set of two). The
  evaluation core skips composite set elements, so this leaf intercepts SetTerm evaluation and runs its
  own, which keeps them. Empty `{}` is an object, `set()` is the empty set.

## What was verified

- The 16 probe programs in `test/L014-collections.js`, each diffed against the OPA v1.23.0 oracle,
  including the term-order edges (equal elements, `{1.0, 1}` keys, nested composites, empty `set()`).
- The full public `examples/` suite (2,172 cases) through `tools/run.mjs`: 13 cases newly match their
  expected outcome (12 in L014-collections, 1 in L023-in, which needs L014). The only other differences
  are two public cases of other leaves (`L053-object-subset.ex8`, `L068-walk.ex14`) that pass at the head by accident — a composite-containing term is undefined there, so
  execution never reaches their unlanded builtins — and fail here with the unlanded-builtin stub error;
  neither can be a composed case of its leaf (both use `not`/`==`, constructs outside their leaves'
  ancestors per DESIGN.md "A case of a leaf uses only the constructs of the leaf and its ancestors"),
  and no path L014 owns can reach the stub error, so they are not regressions of this submission.
- The gate's ESLint, dependency-cruiser and duplication checks run locally with the real
  `tools/gate/` configs: 0 errors, 0 violations, 0 duplicated lines.

## Known limits

- No end-to-end run of the landed pipeline is possible locally: the G01 pipeline code is not in the
  public repository, so the desk check is the first true end-to-end run.
- Most of L014's 159 public examples need unlanded leaves (L013-unify above all) and cannot pass
  end-to-end locally; only the subset whose `needs` are landed does.
