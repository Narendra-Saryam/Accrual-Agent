import assert from "node:assert/strict";
import test from "node:test";
import { hasAnyScope } from "./authorization";

test("authorizes a request when its token contains any required local scope", () => {
  const tokenScopes = new Set(["FinanceApprover"]);
  const securityContext = { checkLocalScope: (scope: string) => tokenScopes.has(scope) };

  assert.equal(hasAnyScope(securityContext, ["FinanceUser", "FinanceApprover"]), true);
});

test("does not authorize an absent context or a token without a required scope", () => {
  const securityContext = { checkLocalScope: (_scope: string) => false };

  assert.equal(hasAnyScope(undefined, ["Admin"]), false);
  assert.equal(hasAnyScope(securityContext, ["Auditor", "Admin"]), false);
});
