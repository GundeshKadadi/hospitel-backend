import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

const APPOINTMENT_TYPES = ["OPD", "FOLLOW_UP", "EMERGENCY"] as const;

const APPOINTMENT_STATUSES = [
  "SCHEDULED",
  "CONFIRMED",
  "CHECKED_IN",
  "IN_CONSULTATION",
  "COMPLETED",
  "NO_SHOW",
  "CANCELLED",
] as const;

type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

function createAppointmentNumber() {
  const year = new Date().getFullYear();
  const uniquePart = `${Date.now()}${Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0")}`;

  return `APT-${year}-${uniquePart}`;
}

function getDayRange(dateValue?: string) {
  const date = dateValue ? new Date(`${dateValue}T00:00:00`) : new Date();

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  date.setHours(0, 0, 0, 0);

  const nextDay = new Date(date);
  nextDay.setDate(nextDay.getDate() + 1);

  return { start: date, end: nextDay };
}

function isValidStatus(value: unknown): value is AppointmentStatus {
  return (
    typeof value === "string" &&
    APPOINTMENT_STATUSES.includes(value as AppointmentStatus)
  );
}

// GET /api/appointments/stats?date=2026-10-13
// Keep this route before /:id.
router.get("/stats", async (req, res) => {
  try {
    const dateValue =
      typeof req.query.date === "string"
        ? req.query.date
        : undefined;

    if (dateValue && !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
      return res.status(400).json({
        success: false,
        message: "Date must use YYYY-MM-DD format.",
      });
    }

    const range = getDayRange(dateValue);

    if (!range) {
      return res.status(400).json({
        success: false,
        message: "Invalid date.",
      });
    }

    // Appointments scheduled for the selected day.
    const where = {
      scheduledAt: {
        gte: range.start,
        lt: range.end,
      },
    };

    // Department insights include appointments across all dates.
    const [
      total,
      confirmed,
      waiting,
      noShows,
      completed,
      cancelled,
      departmentAppointments,
    ] = await Promise.all([
      prisma.appointment.count({ where }),

      prisma.appointment.count({
        where: { ...where, status: "CONFIRMED" },
      }),

      prisma.appointment.count({
        where: {
          ...where,
          status: {
            in: ["CHECKED_IN", "IN_CONSULTATION"],
          },
        },
      }),

      prisma.appointment.count({
        where: { ...where, status: "NO_SHOW" },
      }),

      prisma.appointment.count({
        where: { ...where, status: "COMPLETED" },
      }),

      prisma.appointment.count({
        where: { ...where, status: "CANCELLED" },
      }),

      prisma.appointment.findMany({
        select: {
          doctor: {
            select: {
              department: true,
            },
          },
          status: true,
        },
      }),
    ]);

    const departmentCounts = new Map<
      string,
      { total: number; active: number }
    >();

    for (const appointment of departmentAppointments) {
      const department =
        appointment.doctor.department?.trim() || "Unassigned";

      const current = departmentCounts.get(department) ?? {
        total: 0,
        active: 0,
      };

      current.total += 1;

      if (
        appointment.status !== "CANCELLED" &&
        appointment.status !== "NO_SHOW"
      ) {
        current.active += 1;
      }

      departmentCounts.set(department, current);
    }

    return res.status(200).json({
      success: true,
      data: {
        date: range.start.toISOString().slice(0, 10),
        total,
        confirmed,
        waiting,
        noShows,
        completed,
        cancelled,
        availableSlots: null,
        departments: Array.from(
          departmentCounts,
          ([name, counts]) => ({
            name,
            total: counts.total,
            active: counts.active,
          }),
        ).sort((a, b) => b.total - a.total),
      },
    });
  } catch (error) {
    console.error("Appointment statistics error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve appointment statistics.",
    });
  }
});

// GET /api/appointments?date=2026-10-13&status=CONFIRMED&doctorId=...
router.get("/", async (req, res) => {
  try {
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    const status =
      typeof req.query.status === "string"
        ? req.query.status.trim().toUpperCase()
        : "";

    const doctorId =
      typeof req.query.doctorId === "string"
        ? req.query.doctorId.trim()
        : "";

    const patientId =
      typeof req.query.patientId === "string"
        ? req.query.patientId.trim()
        : "";

    const department =
      typeof req.query.department === "string"
        ? req.query.department.trim()
        : "";

    const dateValue =
      typeof req.query.date === "string" ? req.query.date : undefined;

    if (status && !isValidStatus(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${APPOINTMENT_STATUSES.join(", ")}.`,
      });
    }

    if (dateValue && !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
      return res.status(400).json({
        success: false,
        message: "Date must use YYYY-MM-DD format.",
      });
    }

    const range = dateValue ? getDayRange(dateValue) : null;

    if (dateValue && !range) {
      return res.status(400).json({
        success: false,
        message: "Invalid date.",
      });
    }

    const appointments = await prisma.appointment.findMany({
      where: {
        ...(range
          ? {
              scheduledAt: {
                gte: range.start,
                lt: range.end,
              },
            }
          : {}),
        ...(status ? { status } : {}),
        ...(doctorId ? { doctorId } : {}),
        ...(patientId ? { patientId } : {}),
        ...(department
          ? {
              doctor: {
                department: {
                  equals: department,
                  mode: "insensitive",
                },
              },
            }
          : {}),
        ...(search
          ? {
              OR: [
                {
                  appointmentNumber: {
                    contains: search,
                    mode: "insensitive",
                  },
                },
                {
                  patient: {
                    OR: [
                      {
                        firstName: {
                          contains: search,
                          mode: "insensitive",
                        },
                      },
                      {
                        lastName: {
                          contains: search,
                          mode: "insensitive",
                        },
                      },
                      {
                        patientNumber: {
                          contains: search,
                          mode: "insensitive",
                        },
                      },
                    ],
                  },
                },
                {
                  doctor: {
                    OR: [
                      {
                        firstName: {
                          contains: search,
                          mode: "insensitive",
                        },
                      },
                      {
                        lastName: {
                          contains: search,
                          mode: "insensitive",
                        },
                      },
                      {
                        doctorNumber: {
                          contains: search,
                          mode: "insensitive",
                        },
                      },
                    ],
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        patient: true,
        doctor: true,
      },
      orderBy: {
        scheduledAt: "asc",
      },
    });

    return res.status(200).json({
      success: true,
      count: appointments.length,
      data: appointments,
    });
  } catch (error) {
    console.error("List appointments error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve appointments.",
    });
  }
});

// POST /api/appointments
router.post("/", async (req, res) => {
  try {
    const {
      patientId,
      doctorId,
      scheduledAt,
      type = "OPD",
      reason,
      notes,
    } = req.body ?? {};

    if (
      typeof patientId !== "string" ||
      !patientId.trim() ||
      typeof doctorId !== "string" ||
      !doctorId.trim() ||
      typeof scheduledAt !== "string" ||
      !scheduledAt.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Patient, doctor, and appointment date/time are required.",
      });
    }

    if (
      typeof type !== "string" ||
      !APPOINTMENT_TYPES.includes(
        type.trim().toUpperCase() as (typeof APPOINTMENT_TYPES)[number]
      )
    ) {
      return res.status(400).json({
        success: false,
        message: `Invalid appointment type. Allowed values: ${APPOINTMENT_TYPES.join(", ")}.`,
      });
    }

    const appointmentDate = new Date(scheduledAt);

    if (Number.isNaN(appointmentDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid appointment date and time.",
      });
    }

    const [patient, doctor] = await Promise.all([
      prisma.patient.findUnique({
        where: { id: patientId.trim() },
        select: {
          id: true,
          patientNumber: true,
          firstName: true,
          lastName: true,
        },
      }),
      prisma.doctor.findUnique({
        where: { id: doctorId.trim() },
        select: {
          id: true,
          doctorNumber: true,
          firstName: true,
          lastName: true,
          isActive: true,
        },
      }),
    ]);

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: "Patient not found. Select a registered patient.",
      });
    }

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found. Select a registered doctor.",
      });
    }

    if (!doctor.isActive) {
      return res.status(400).json({
        success: false,
        message: "Appointments cannot be booked with an inactive doctor.",
      });
    }

    // Prevent a doctor or patient from having two active appointments
    // at the exact same date and time.
    const conflict = await prisma.appointment.findFirst({
      where: {
        scheduledAt: appointmentDate,
        status: { not: "CANCELLED" },
        OR: [
          { doctorId: doctor.id },
          { patientId: patient.id },
        ],
      },
      include: {
        doctor: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
        patient: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    if (conflict) {
      const doctorConflict = conflict.doctorId === doctor.id;

      return res.status(409).json({
        success: false,
        message: doctorConflict
          ? "This doctor already has an appointment at that time."
          : "This patient already has an appointment at that time.",
      });
    }

    const appointment = await prisma.appointment.create({
      data: {
        appointmentNumber: createAppointmentNumber(),
        patientId: patient.id,
        doctorId: doctor.id,
        scheduledAt: appointmentDate,
        type: type.trim().toUpperCase(),
        status: "SCHEDULED",
        reason:
          typeof reason === "string" && reason.trim()
            ? reason.trim()
            : null,
        notes:
          typeof notes === "string" && notes.trim()
            ? notes.trim()
            : null,
      },
      include: {
        patient: true,
        doctor: true,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Appointment created successfully.",
      data: appointment,
    });
  } catch (error) {
    console.error("Create appointment error:", error);

    const prismaError = error as { code?: string };

    if (prismaError.code === "P2003") {
      return res.status(400).json({
        success: false,
        message: "The selected patient or doctor is invalid.",
      });
    }

    if (prismaError.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Unable to generate a unique appointment number. Please retry.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create appointment.",
    });
  }
});

// PATCH /api/appointments/:id/status
router.patch("/:id/status", async (req, res) => {
  try {
    const { status } = req.body ?? {};

    if (!isValidStatus(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${APPOINTMENT_STATUSES.join(", ")}.`,
      });
    }

    const existing = await prisma.appointment.findUnique({
      where: { id: req.params.id },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found.",
      });
    }

    if (
      existing.status === "CANCELLED" &&
      status !== "CANCELLED"
    ) {
      return res.status(400).json({
        success: false,
        message: "Cancelled appointments cannot be reopened through this endpoint.",
      });
    }

    const appointment = await prisma.appointment.update({
      where: { id: existing.id },
      data: { status },
      include: {
        patient: true,
        doctor: true,
      },
    });

    return res.status(200).json({
      success: true,
      message: "Appointment status updated successfully.",
      data: appointment,
    });
  } catch (error) {
    console.error("Update appointment status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update appointment status.",
    });
  }
});

// GET /api/appointments/:id
router.get("/:id", async (req, res) => {
  try {
    const appointment = await prisma.appointment.findUnique({
      where: { id: req.params.id },
      include: {
        patient: true,
        doctor: true,
      },
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found.",
      });
    }

    return res.status(200).json({
      success: true,
      data: appointment,
    });
  } catch (error) {
    console.error("Get appointment error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve appointment.",
    });
  }
});

export default router;