// L016-imports: `import data.…` and `import input.…`, with and without `as`, the no-op imports
// (`rego.v1`, `future.keywords.*`), their compile errors (DESIGN.md "Compile stages" and "Leaves").
//
// What this stage owns, and what it does not. The `modules` stage (L004, landed) already builds the
// per-module alias map for `data` imports and resolves every use of a `data` alias, and it already
// throws on a duplicate `data` alias. It skips every other import head, so two things are left for
// this stage, and only these two:
//
//   1. The import errors OPA v1.23.0 raises that no earlier stage raises: a duplicate alias across
//      `data` and `input` imports (the modules stage sees only `data`, and throws at the first
//      duplicate where OPA reports every one), a reserved alias (`as data`, `as input`), an import
//      path that is not a legal `future`/`rego` import, and an import path with a non-string segment
//      (`data.foo[0]`, `data.foo[x]`). The parse errors are raised with OPA's code
//      (`rego_parse_error`; a case compares only the code for those) and its letter-for-letter
//      message; the compile errors are `rego_compile_error` with OPA's message to the letter
//      (`import must not shadow <the first import, as written>`), every one of them, in OPA's order.
//   2. The `input` aliases: an `import input.…` alias is rewritten at every use to its `input` ref,
//      in place, before the `modules` stage runs. The rewrite reuses the modules stage's own resolver
//      (`resolveRule` of `./modules/resolve.js`, a landed parent's export) with a context that holds
//      only the module's `input` aliases, so a use of a `data` alias is left exactly as the modules
//      stage expects it, no rule name is resolved here, and a locally bound name always wins over an
//      alias, as OPA's compiler does. A rewritten `input` ref then passes through the modules stage
//      unchanged, as a ref whose head is `input` is none of its business.
//
// A stage may rewrite the program in place; this one rewrites rule bodies only, never a rule head's
// name (a rule `bar := 1` defines `data.<package>.bar` even when `bar` is an import alias, as OPA
// does), never an import, and never the query, which has no imports.

import { CODES, compileErrors, regoError } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { resolveRule } from './modules/resolve.js';

/** The names OPA v1.23.0's parser refuses as an import alias. */
const RESERVED_ALIASES = new Set(['data', 'input']);

/** The words `future.keywords.<word>` may name: OPA's own list, in its message's order. */
const FUTURE_KEYWORDS = new Set(['and', 'contains', 'every', 'if', 'in', 'not', 'or']);

/** The `rego` imports OPA accepts. */
const REGO_VERSIONS = new Set(['v1', 'v2']);

/** The bound name of an import, or null when it binds none (`import data`, `import input`). */
function aliasNameOf(imp) {
  if (imp.alias !== null && imp.alias !== undefined) return imp.alias;
  const last = imp.path.path[imp.path.path.length - 1];
  return last !== undefined && last.kind === 'Scalar' && typeof last.value === 'string' ? last.value : null;
}

/** The dotted text of an import path, as OPA writes it in an error (`rego.v3`, `data.a.b`). */
function dottedPathOf(imp) {
  const parts = [imp.path.head.name];
  for (const seg of imp.path.path) {
    if (seg.kind === 'Scalar' && typeof seg.value === 'string') parts.push(seg.value);
    else if (seg.kind === 'Scalar') parts.push(String(seg.value));
    else parts.push(seg.text ?? '');
  }
  return parts.join('.');
}

/** OPA's token name for a term in an import path segment (`var`, `number`, `boolean`, ...). */
function segmentTokenName(seg) {
  if (seg.kind === 'Var') return 'var';
  if (seg.kind === 'Ref') return 'ref';
  if (seg.kind === 'Call') return 'call';
  if (seg.kind === 'Scalar') {
    if (typeof seg.value === 'number' || (seg.value !== null && typeof seg.value === 'object')) return 'number';
    if (typeof seg.value === 'boolean') return 'boolean';
    if (seg.value === null) return 'null';
    return 'string';
  }
  return String(seg.kind ?? 'term').toLowerCase();
}

/**
 * The parse error of one import, or null when the import parses as OPA parses it. The seed parser
 * already rejects an import path whose head is none of `data`, `future`, `input`, `rego`, and an
 * alias that is not an identifier; what it does not check is a reserved alias, a `future` or `rego`
 * import that names nothing legal, and a path segment that is not a string.
 */
function parseErrorOf(imp) {
  if (imp.alias !== null && imp.alias !== undefined && RESERVED_ALIASES.has(imp.alias)) {
    return regoError(
      CODES.parse,
      `unexpected import alias, must not be a reserved name, got: ${imp.alias}`,
    );
  }
  const head = imp.path.head.name;
  const segments = imp.path.path.map((seg) => (seg.kind === 'Scalar' ? seg.value : null));
  if (head === 'future') {
    if (segments.length === 0 || segments[0] !== 'keywords') {
      return regoError(CODES.parse, 'invalid import, must be `future.keywords`');
    }
    if (segments.length > 2 || (segments.length === 2 && !FUTURE_KEYWORDS.has(segments[1]))) {
      return regoError(
        CODES.parse,
        'unexpected keyword, must be one of [and contains every if in not or]',
      );
    }
  }
  if (head === 'rego') {
    if (segments.length !== 1 || !REGO_VERSIONS.has(segments[0])) {
      return regoError(
        CODES.parse,
        `invalid import \`${dottedPathOf(imp)}\`, must be one of: \`rego.v1\`, \`rego.v2\``,
      );
    }
  }
  for (const seg of imp.path.path) {
    if (seg.kind === 'Scalar' && typeof seg.value === 'string') continue;
    return regoError(CODES.parse, `unexpected ${segmentTokenName(seg)} token: expecting string`);
  }
  return null;
}

/**
 * The import errors of all modules, in OPA's order. A parse error stops everything at once, as
 * OPA parses before it compiles: the first one, in module order then import order, is the error.
 * Otherwise every duplicate alias is reported, one error per later import, each naming the first
 * import it shadows, in module order then import order. Only `data` and `input` imports bind a
 * name; `future` and `rego` imports bind none and never shadow.
 */
function importErrorsOf(modules) {
  for (const mod of modules) {
    for (const imp of mod.imports ?? []) {
      const error = parseErrorOf(imp);
      if (error !== null) throw error;
    }
  }
  const errors = [];
  for (const mod of modules) {
    const firstByName = new Map();
    for (const imp of mod.imports ?? []) {
      const head = imp.path.head.name;
      if (head !== 'data' && head !== 'input') continue;
      const name = aliasNameOf(imp);
      if (name === null) continue;
      const first = firstByName.get(name);
      if (first !== undefined) {
        errors.push({ code: CODES.compile, message: `import must not shadow ${first.text}` });
      } else {
        firstByName.set(name, imp);
      }
    }
  }
  return errors;
}

/** Rewrites every use of an `input` alias in one module to its `input` ref. */
function rewriteInputAliases(mod) {
  const aliases = new Map();
  for (const imp of mod.imports ?? []) {
    if (imp.path.head.name !== 'input') continue;
    const name = aliasNameOf(imp);
    if (name !== null) aliases.set(name, { ref: imp.path, text: imp.text });
  }
  if (aliases.size === 0) return;
  // A context with only this module's `input` aliases, and no rule tree to resolve calls against:
  // the modules stage rebuilds the tree and resolves everything else afterwards.
  const ctx = {
    tree: null,
    lookupNode: () => undefined,
    pkgScalars: [],
    pkgRules: new Set(),
    locals: new Set(),
    aliases,
  };
  for (const rule of mod.rules) resolveRule(rule, ctx);
}

/** The `imports` stage: the import errors, then the `input` aliases resolved in place. */
export function resolveImports(program) {
  const errors = importErrorsOf(program.modules);
  if (errors.length > 0) throw compileErrors(errors);
  for (const mod of program.modules) rewriteInputAliases(mod);
}

defineStage('imports', resolveImports);
