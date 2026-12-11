// L015-compare: `==`, `!=`, `<`, `<=`, `>`, `>=` over OPA's total order.
//
// The comparison itself is the landed core's: compare() in src/core/value.js
// is OPA's total order (ast.Compare) — by type first (null, boolean, number,
// string, array, object, set), then within the type, with exact decimal
// numbers — and equal() is keyOf equality, which agrees with compare() == 0.
// This leaf only wires the six catalogue builtins to it. Comparison builtins
// never throw in OPA: they take (any, any), and a call that returns false
// simply does not hold as a literal, so no operand checks are needed here.

import { compare, equal } from '../core/value.js';
import { defineBuiltin } from '../core/registry.js';

const ordered = (args) => compare(args[0], args[1]);

defineBuiltin('equal', { fn: (args) => equal(args[0], args[1]) });
defineBuiltin('neq', { fn: (args) => !equal(args[0], args[1]) });
defineBuiltin('lt', { fn: (args) => ordered(args) < 0 });
defineBuiltin('lte', { fn: (args) => ordered(args) <= 0 });
defineBuiltin('gt', { fn: (args) => ordered(args) > 0 });
defineBuiltin('gte', { fn: (args) => ordered(args) >= 0 });
