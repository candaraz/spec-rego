# L016-imports

Imports: `import data.…` and `import input.…`, with and without `as`, the no-op imports
(`rego.v1`, `future.keywords.*`), their compile errors.

## What the stage does

`resolveImports(program)` is the `imports` compile stage, the first stage that runs. It does two
things, and only two things:

1. **The import errors.** A parse error stops everything at once, as OPA parses before it compiles
   (the first one, in module order then import order): a reserved alias (`as data`, `as input`),
   an import path that is not a legal `future`/`rego` import, and an import path with a non-string
   segment (`data.foo[0]`, `data.foo[x]`). Otherwise every duplicate alias is reported, one
   `rego_compile_error` per later import, each naming the first import it shadows, in module order
   then import order. Only `data` and `input` imports bind a name; `future` and `rego` imports bind
   none and never shadow.
2. **The `input` aliases.** An `import input.…` alias is rewritten at every use to its `input` ref,
   in place, before the `modules` stage runs. The rewrite reuses the modules stage's own resolver
   with a context holding only the module's `input` aliases, so a `data` alias is left exactly as
   the modules stage expects it, no rule name is resolved here, and a locally bound name always
   wins over an alias.

## What it deliberately does not do

The `modules` stage (L004, landed) already builds the per-module alias map for `data` imports,
resolves every use of a `data` alias, and throws on a duplicate `data` alias; this stage does not
repeat any of that. The seed parser already rejects an import path whose head is none of `data`,
`future`, `input`, `rego`, and an alias that is not an identifier; this stage does not repeat that
either. A rule head named like an alias still defines the package rule (`bar := 1` defines
`data.<package>.bar` even when `bar` is an import alias), and the query is never touched: it has
no imports.

## OPA behaviour this rests on (all probed against OPA v1.23.0)

- `import input.foo as bar` / `import input.foo` resolve `bar` / `foo` to `input.foo`.
- A duplicate alias reports `import must not shadow <the first import, as written>`, every duplicate,
  located at the later import; a `data`/`input` mix counts the same as two of one kind.
- `as data` / `as input`: `unexpected import alias, must not be a reserved name, got: <name>`.
- `import future` / `import future.foo`: `invalid import, must be \`future.keywords\``;
  `import future.keywords.<unknown>`: `unexpected keyword, must be one of [and contains every if in
  not or]`; `import future.keywords` and `import future.keywords.<known>` are no-ops.
- `import rego` / `import rego.v3`: `` invalid import `<dotted>`, must be one of: `rego.v1`, `rego.v2` ``;
  `rego.v1` and `rego.v2` are no-ops.
- A non-string import path segment: `unexpected <var|number|boolean|null|ref> token: expecting string`.
- A locally bound name wins over an import alias; the same path under two different aliases is fine;
  a bare `import data` / `import input` binds nothing and is fine.

## Limits

Hidden cases are unpublished by definition, and the full end-to-end `rego()` API cannot be run
locally because the landed G01 pipeline code is not in the public repo; the desk check is the first
true end-to-end run. The public examples (30 keyword-ref cases) already passed at the head this was
built on, via the modules stage's `data`-alias handling; the new behaviour here is the `input`
aliases and the import errors, covered by `test/L016-imports.js`.
