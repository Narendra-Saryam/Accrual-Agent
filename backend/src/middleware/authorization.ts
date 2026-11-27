import type { XsuaaSecurityContext } from "@sap/xssec";

type ScopeContext = Pick<XsuaaSecurityContext, "checkLocalScope">;

export function hasAnyScope(
  securityContext: ScopeContext | undefined,
  scopes: readonly string[],
): boolean {
  return Boolean(securityContext && scopes.some((scope) => securityContext.checkLocalScope(scope)));
}
