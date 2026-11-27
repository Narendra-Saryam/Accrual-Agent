import * as xsenv from "@sap/xsenv";
import { createSecurityContext, errors, XsuaaService } from "@sap/xssec";
import type { XsuaaSecurityContext } from "@sap/xssec";
import type { Request, RequestHandler } from "express";
import { hasAnyScope } from "./authorization";

xsenv.loadEnv();

const { uaa } = xsenv.getServices<{
  uaa: ConstructorParameters<typeof XsuaaService>[0];
}>({ uaa: { tag: "xsuaa" } });
const xsuaaService = new XsuaaService(uaa);
const securityContexts = new WeakMap<Request, XsuaaSecurityContext>();

export const authenticateRequest: RequestHandler = async (req, res, next) => {
  try {
    const securityContext = await createSecurityContext(xsuaaService, { req });
    securityContexts.set(req, securityContext);
    next();
  } catch (error) {
    if (error instanceof errors.ValidationError) {
      res.status(401).json({ error: "Authentication is required." });
      return;
    }
    next(error);
  }
};

export function requireAnyScope(...scopes: string[]): RequestHandler {
  return (req, res, next) => {
    const securityContext = securityContexts.get(req);
    if (!securityContext) {
      res.status(401).json({ error: "Authentication is required." });
      return;
    }
    if (!hasAnyScope(securityContext, scopes)) {
      res.status(403).json({ error: "You are not authorized to perform this action." });
      return;
    }
    next();
  };
}

export const requireApplicationRole = requireAnyScope(
  "FinanceUser",
  "FinanceApprover",
  "Admin",
  "Auditor",
);
