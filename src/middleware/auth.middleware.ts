import { createHash } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { prisma } from "../config/prisma.js";

const SESSION_COOKIE = "citycare_session";

type AuthenticatedUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  patientId: string | null;
};

export type AuthenticatedRequest = Request & { authUser?: AuthenticatedUser };

function readSessionToken(req: Request): string | null {
  const item = req.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return item ? item.slice(SESSION_COOKIE.length + 1) || null : null;
}

function clearSessionCookie(res: Parameters<RequestHandler>[1]): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
}

export function requireRoles(...allowedRoles: readonly string[]): RequestHandler {
  return async (req, res, next) => {
    const token = readSessionToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: "Sign in to continue." });
    }

    try {
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const session = await prisma.userSession.findUnique({
        where: { tokenHash },
        include: {
          user: { select: { id: true, email: true, name: true, role: true, patientId: true } },
        },
      });

      if (!session || session.expiresAt <= new Date()) {
        if (session) await prisma.userSession.delete({ where: { id: session.id } });
        clearSessionCookie(res);
        return res.status(401).json({ success: false, message: "Session expired. Sign in again." });
      }

      if (!allowedRoles.includes(session.user.role)) {
        return res.status(403).json({ success: false, message: "Your account is not permitted to access this resource." });
      }

      (req as AuthenticatedRequest).authUser = session.user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}