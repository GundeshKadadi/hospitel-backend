import { randomBytes } from "node:crypto";
import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { AuthenticatedRequest, requireRoles } from "../middleware/auth.middleware.js";

const router = Router();
const APPOINTMENT_TYPES = ["OPD", "FOLLOW_UP", "EMERGENCY"];

function currentUser(req: Parameters<Parameters<typeof router.get>[1]>[0]) {
  return (req as AuthenticatedRequest).authUser;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dateRange() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

router.get("/patient/overview", requireRoles("PATIENT"), async (req, res, next) => {
  try {
    const patientId = currentUser(req)?.patientId;
    if (!patientId) return res.status(403).json({ success: false, message: "Patient account is not linked to a patient record." });
    const [patient, appointments, admissions] = await Promise.all([
      prisma.patient.findUnique({ where: { id: patientId } }),
      prisma.appointment.findMany({
        where: { patientId, scheduledAt: { gte: new Date() }, status: { notIn: ["CANCELLED", "NO_SHOW"] } },
        include: { doctor: { select: { firstName: true, lastName: true, specialization: true, department: true } } },
        orderBy: { scheduledAt: "asc" },
        take: 10,
      }),
      prisma.admission.findMany({
        where: { patientId },
        include: { doctor: { select: { firstName: true, lastName: true } }, bed: { include: { ward: true } } },
        orderBy: { admittedAt: "desc" },
        take: 10,
      }),
    ]);
    if (!patient) return res.status(404).json({ success: false, message: "Patient record not found." });
    return res.json({ success: true, data: { patient, appointments, admissions } });
  } catch (error) {
    return next(error);
  }
});

router.patch("/patient/profile", requireRoles("PATIENT"), async (req, res, next) => {
  try {
    const patientId = currentUser(req)?.patientId;
    if (!patientId) return res.status(403).json({ success: false, message: "Patient account is not linked to a patient record." });
    const body = isObject(req.body) ? req.body : {};
    const data: Record<string, string | null> = {};
    for (const field of ["phone", "address", "city", "state", "pincode", "emergencyContact", "emergencyName", "emergencyPhone", "emergencyRelation", "allergies"] as const) {
      if (body[field] === undefined) continue;
      if (body[field] !== null && typeof body[field] !== "string") {
        return res.status(400).json({ success: false, message: `${field} must be text or null.` });
      }
      data[field] = typeof body[field] === "string" ? body[field].trim() || null : null;
    }
    if (!Object.keys(data).length) return res.status(400).json({ success: false, message: "No editable profile fields were provided." });
    const patient = await prisma.patient.update({ where: { id: patientId }, data });
    return res.json({ success: true, data: patient });
  } catch (error) {
    return next(error);
  }
});

router.get("/patient/doctors", requireRoles("PATIENT"), async (_req, res, next) => {
  try {
    const doctors = await prisma.doctor.findMany({
      where: { isActive: true },
      select: { id: true, firstName: true, lastName: true, specialization: true, department: true, qualification: true, yearsOfExperience: true, consultationFee: true, availability: true },
      orderBy: [{ department: "asc" }, { firstName: "asc" }],
    });
    return res.json({ success: true, count: doctors.length, data: doctors });
  } catch (error) {
    return next(error);
  }
});

router.get("/patient/appointments", requireRoles("PATIENT"), async (req, res, next) => {
  try {
    const patientId = currentUser(req)?.patientId;
    if (!patientId) return res.status(403).json({ success: false, message: "Patient account is not linked to a patient record." });
    const appointments = await prisma.appointment.findMany({
      where: { patientId },
      include: { doctor: { select: { id: true, firstName: true, lastName: true, specialization: true, department: true, consultationFee: true } } },
      orderBy: { scheduledAt: "desc" },
      take: 100,
    });
    return res.json({ success: true, count: appointments.length, data: appointments });
  } catch (error) {
    return next(error);
  }
});

router.get("/patient/records", requireRoles("PATIENT"), async (req, res, next) => {
  try {
    const patientId = currentUser(req)?.patientId;
    if (!patientId) return res.status(403).json({ success: false, message: "Patient account is not linked to a patient record." });
    const records = await prisma.moduleRecord.findMany({
      where: { module: { in: ["laboratory", "radiology", "pharmacy", "billing", "insurance"] } },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    const data = records.filter((record) => isObject(record.data) && record.data.patientId === patientId);
    return res.json({ success: true, count: data.length, data });
  } catch (error) {
    return next(error);
  }
});

router.post("/patient/appointments", requireRoles("PATIENT"), async (req, res, next) => {
  try {
    const patientId = currentUser(req)?.patientId;
    if (!patientId) return res.status(403).json({ success: false, message: "Patient account is not linked to a patient record." });
    const { doctorId, scheduledAt, type = "OPD", reason } = req.body ?? {};
    if (typeof doctorId !== "string" || !doctorId.trim() || typeof scheduledAt !== "string") {
      return res.status(400).json({ success: false, message: "Doctor and appointment date/time are required." });
    }
    if (typeof type !== "string" || !APPOINTMENT_TYPES.includes(type.trim().toUpperCase())) {
      return res.status(400).json({ success: false, message: "Invalid appointment type." });
    }
    const date = new Date(scheduledAt);
    if (Number.isNaN(date.getTime()) || date <= new Date()) {
      return res.status(400).json({ success: false, message: "Appointment date must be in the future." });
    }
    const doctor = await prisma.doctor.findFirst({ where: { id: doctorId.trim(), isActive: true } });
    if (!doctor) return res.status(404).json({ success: false, message: "Active doctor not found." });
    const conflict = await prisma.appointment.findFirst({
      where: { scheduledAt: date, status: { not: "CANCELLED" }, OR: [{ doctorId: doctor.id }, { patientId }] },
      select: { id: true, doctorId: true },
    });
    if (conflict) {
      return res.status(409).json({ success: false, message: conflict.doctorId === doctor.id ? "This doctor already has an appointment at that time." : "You already have an appointment at that time." });
    }
    const appointment = await prisma.appointment.create({
      data: {
        appointmentNumber: `APT-${new Date().getFullYear()}-${Date.now()}${randomBytes(2).toString("hex")}`,
        patientId,
        doctorId: doctor.id,
        scheduledAt: date,
        type: type.trim().toUpperCase(),
        status: "SCHEDULED",
        reason: typeof reason === "string" && reason.trim() ? reason.trim() : null,
      },
      include: { patient: true, doctor: true },
    });
    return res.status(201).json({ success: true, data: appointment });
  } catch (error) {
    return next(error);
  }
});

router.get("/doctor/summary", requireRoles("DOCTOR"), async (req, res, next) => {
  try {
    const user = currentUser(req);
    const doctor = user ? await prisma.doctor.findFirst({ where: { email: user.email, isActive: true } }) : null;
    if (!doctor) return res.status(404).json({ success: false, message: "No active doctor profile is linked to this account email." });
    const { start, end } = dateRange();
    const appointments = await prisma.appointment.findMany({
      where: { doctorId: doctor.id, scheduledAt: { gte: start, lt: end } },
      include: { patient: { select: { id: true, patientNumber: true, firstName: true, lastName: true, dateOfBirth: true } } },
      orderBy: { scheduledAt: "asc" },
    });
    return res.json({ success: true, data: { doctor, appointments } });
  } catch (error) {
    return next(error);
  }
});

router.get("/nurse/summary", requireRoles("NURSE"), async (_req, res, next) => {
  try {
    const records = await prisma.moduleRecord.findMany({ where: { module: "nursing" }, orderBy: { createdAt: "desc" }, take: 100 });
    return res.json({ success: true, count: records.length, data: records });
  } catch (error) {
    return next(error);
  }
});

router.get("/receptionist/summary", requireRoles("RECEPTIONIST"), async (_req, res, next) => {
  try {
    const { start, end } = dateRange();
    const [appointments, patients, activeAdmissions, waitingAppointments, invoices] = await Promise.all([
      prisma.appointment.findMany({
        where: { scheduledAt: { gte: start, lt: end } },
        include: { patient: { select: { id: true, patientNumber: true, firstName: true, lastName: true } }, doctor: { select: { firstName: true, lastName: true, department: true } } },
        orderBy: { scheduledAt: "asc" },
      }),
      prisma.patient.count(),
      prisma.admission.count({ where: { status: { in: ["ADMITTED", "DISCHARGE_PENDING"] } } }),
      prisma.appointment.count({ where: { scheduledAt: { gte: start, lt: end }, status: { in: ["SCHEDULED", "CONFIRMED", "CHECKED_IN"] } } }),
      prisma.moduleRecord.findMany({ where: { module: "billing" }, select: { data: true }, take: 500 }),
    ]);
    const pendingPayments = invoices.reduce((total, invoice) => {
      if (!isObject(invoice.data) || invoice.data.recordType !== "invoice") return total;
      const balance = Number(invoice.data.balanceAmount ?? 0);
      return total + (Number.isFinite(balance) ? balance : 0);
    }, 0);
    return res.json({ success: true, data: { appointments, patients, activeAdmissions, waitingAppointments, pendingPayments } });
  } catch (error) {
    return next(error);
  }
});

export default router;