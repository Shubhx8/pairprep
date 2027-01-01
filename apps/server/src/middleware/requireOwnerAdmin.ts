import { Request, Response, NextFunction } from "express";

function getRequestId(res: Response): string {
  return (res.getHeader("X-Request-Id") as string) || "";
}

/**
 * Authorization guard restricting access strictly to active `owner-admin` users.
 * Returns 401 for anonymous, guest, or disabled principals, and 403 for standard users.
 * Reused by T30 (`routes/admin.ts`) and T31 (`MET-1` metrics).
 */
export function requireOwnerAdmin(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Cache-Control", "no-store");

  const principal = req.principal;
  if (!principal || principal.type !== "user" || principal.user?.disabled === true) {
    res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication required",
        requestId: getRequestId(res),
      },
    });
    return;
  }

  if (principal.role !== "owner-admin") {
    res.status(403).json({
      error: {
        code: "FORBIDDEN",
        message: "Owner-admin access required",
        requestId: getRequestId(res),
      },
    });
    return;
  }

  next();
}
