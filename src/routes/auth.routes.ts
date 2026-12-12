import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();
const SESSION_COOKIE = "citycare_session";
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const STAFF_ROLES = ["ADMIN", "STAFF", "DOCTOR", "NURSE", "RECEPTIONIST", "PHARMACIST", "LAB_TECHNICIAN"] as const;

type PublicUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  patientId: string | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, 64, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [saltHex, keyHex] = storedHash.split(":");
  if (!saltHex || !keyHex || !/^[a-f0-9]+$/i.test(saltHex) || !/^[a-f0-9]+$/i.test(keyHex)) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expectedKey = Buffer.from(keyHex, "hex");
  const actualKey = await deriveKey(password, salt);
  return expectedKey.length === actualKey.length && timingSafeEqual(expectedKey, actualKey);
}

function sessionTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function getSessionToken(req: Request): string | null {
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? cookie.slice(SESSION_COOKIE.length + 1) || null : null;
}

function setSessionCookie(res: Response, token: string): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DURATION_MS / 1000}${secure}`);
}

function clearSessionCookie(res: Response): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
}

function publicUser(user: PublicUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    patientId: user.patientId,
  };
}

async function createSession(user: PublicUser, res: Response): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await prisma.userSession.create({
    data: {
      tokenHash: sessionTokenHash(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_DURATION_MS),
    },
  });
  setSessionCookie(res, token);
}

router.post("/register", async (req, res, next) => {
  try {
    const body = isObject(req.body) ? req.body : {};
    const name = typeof body.fullName === "string" ? body.fullName.trim().replace(/\s+/g, " ") : "";
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const nameParts = name.split(" ");

    if (name.length < 2 || !isEmail(email) || !/^[6-9]\d{9}$/.test(phone) || password.length < 8 || Buffer.byteLength(password, "utf8") > 128) {
      return res.status(400).json({ success: false, message: "Enter a valid name, email, Indian mobile number, and password between 8 and 128 bytes." });
    }

    const passwordHash = await hashPassword(password);
    const user = await prisma.$transaction(async (tx) => {
      const patient = await tx.patient.create({
        data: {
          patientNumber: `HOSP-${Date.now()}-${randomBytes(3).toString("hex")}`,
          firstName: nameParts[0],
          lastName: nameParts.slice(1).join(" ") || nameParts[0],
          email,
          phone: `+91${phone}`,
        },
      });
      return tx.userAccount.create({
        data: { email, name, passwordHash, role: "PATIENT", patientId: patient.id },
        select: { id: true, email: true, name: true, role: true, patientId: true },
      });
    });

    await createSession(user, res);
    return res.status(201).json({ success: true, data: { user: publicUser(user) } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return res.status(409).json({ success: false, message: "An account with this email already exists." });
    }
    return next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const body = isObject(req.body) ? req.body : {};
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    const password = typeof body.password === "string" ? body.password : "";
    const user = email && password
      ? await prisma.userAccount.findUnique({ where: { email } })
      : null;

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ success: false, message: "Email or password is incorrect." });
    }

    const account = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      patientId: user.patientId,
    };
    await createSession(account, res);
    return res.status(200).json({ success: true, data: { user: publicUser(account) } });
  } catch (error) {
    return next(error);
  }
});

router.get("/me", async (req, res, next) => {
  try {
    const token = getSessionToken(req);
    if (!token) return res.status(401).json({ success: false, message: "Not signed in." });

    const session = await prisma.userSession.findUnique({
      where: { tokenHash: sessionTokenHash(token) },
      include: { user: { select: { id: true, email: true, name: true, role: true, patientId: true } } },
    });
    if (!session || session.expiresAt <= new Date()) {
      if (session) await prisma.userSession.delete({ where: { id: session.id } });
      clearSessionCookie(res);
      return res.status(401).json({ success: false, message: "Session expired. Sign in again." });
    }

    return res.status(200).json({ success: true, data: { user: publicUser(session.user) } });
  } catch (error) {
    return next(error);
  }
});

router.post("/logout", async (req, res, next) => {
  try {
    const token = getSessionToken(req);
    if (token) {
      await prisma.userSession.deleteMany({ where: { tokenHash: sessionTokenHash(token) } });
    }
    clearSessionCookie(res);
    return res.status(200).json({ success: true, message: "Signed out." });
  } catch (error) {
    return next(error);
  }
});

router.post("/password-reset/request", async (req, res, next) => {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.AUTH_RESET_FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    return res.status(503).json({ success: false, message: "Password reset email is not configured." });
  }

  try {
    const body = isObject(req.body) ? req.body : {};
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    if (!isEmail(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }

    const user = await prisma.userAccount.findUnique({ where: { email }, select: { id: true, email: true } });
    if (user) {
      const token = randomBytes(32).toString("base64url");
      await prisma.userAccount.update({
        where: { id: user.id },
        data: {
          passwordResetTokenHash: sessionTokenHash(token),
          passwordResetExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      });
      const resetUrl = new URL("/reset-password", process.env.FRONTEND_URL || "http://localhost:3000");
      resetUrl.searchParams.set("token", token);
      const emailResponse = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromEmail,
          to: [user.email],
          subject: "Reset your CityCare password",
          html: `<p>Use this link to reset your CityCare password. It expires in 30 minutes.</p><p><a href="${resetUrl.toString()}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!emailResponse.ok) {
        await prisma.userAccount.update({
          where: { id: user.id },
          data: { passwordResetTokenHash: null, passwordResetExpiresAt: null },
        });
        return res.status(502).json({ success: false, message: "Unable to send password reset email." });
      }
    }

    return res.json({
      success: true,
      message: "If an account exists for that email, a password reset link has been sent.",
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/password-reset/confirm", async (req, res, next) => {
  try {
    const body = isObject(req.body) ? req.body : {};
    const token = typeof body.token === "string" ? body.token : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!token || token.length > 256 || password.length < 8 || Buffer.byteLength(password, "utf8") > 128) {
      return res.status(400).json({ success: false, message: "A valid reset token and password between 8 and 128 bytes are required." });
    }

    const tokenHash = sessionTokenHash(token);
    const user = await prisma.userAccount.findUnique({
      where: { passwordResetTokenHash: tokenHash },
      select: { id: true, passwordResetExpiresAt: true },
    });
    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt <= new Date()) {
      return res.status(400).json({ success: false, message: "This password reset link is invalid or expired." });
    }

    const passwordHash = await hashPassword(password);
    await prisma.$transaction(async (tx) => {
      const updated = await tx.userAccount.updateMany({
        where: { id: user.id, passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { gt: new Date() } },
        data: { passwordHash, passwordResetTokenHash: null, passwordResetExpiresAt: null },
      });
      if (updated.count !== 1) throw new Error("RESET_TOKEN_INVALID");
      await tx.userSession.deleteMany({ where: { userId: user.id } });
    });

    return res.json({ success: true, message: "Password reset successfully. Sign in with your new password." });
  } catch (error) {
    if (error instanceof Error && error.message === "RESET_TOKEN_INVALID") {
      return res.status(400).json({ success: false, message: "This password reset link is invalid or expired." });
    }
    return next(error);
  }
});

router.post("/provision-staff", async (req, res, next) => {
  const configuredKey = process.env.AUTH_PROVISIONING_KEY;
  const providedKey = req.header("x-provisioning-key") ?? "";
  if (!configuredKey) {
    return res.status(503).json({ success: false, message: "Staff account provisioning is not configured." });
  }
  const expected = Buffer.from(configuredKey);
  const provided = Buffer.from(providedKey);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return res.status(401).json({ success: false, message: "Invalid provisioning credentials." });
  }

  try {
    const body = isObject(req.body) ? req.body : {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    const password = typeof body.password === "string" ? body.password : "";
    const role = typeof body.role === "string" ? body.role.trim().toUpperCase() : "";
    if (!name || name.length > 120 || !isEmail(email) || !STAFF_ROLES.includes(role as typeof STAFF_ROLES[number]) || password.length < 8 || Buffer.byteLength(password, "utf8") > 128) {
      return res.status(400).json({ success: false, message: "Provide a valid name, email, staff role, and password between 8 and 128 bytes." });
    }

    const user = await prisma.userAccount.create({
      data: { name, email, role, passwordHash: await hashPassword(password) },
      select: { id: true, email: true, name: true, role: true, patientId: true },
    });
    return res.status(201).json({ success: true, data: { user: publicUser(user) } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return res.status(409).json({ success: false, message: "An account with this email already exists." });
    }
    return next(error);
  }
});

export default router;