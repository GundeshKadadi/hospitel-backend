
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

const ACTIVE_ADMISSION_STATUSES = [
  "ADMITTED",
  "DISCHARGE_PENDING",
];

const ADMISSION_TYPES = [
  "EMERGENCY",
  "PLANNED",
  "TRANSFER",
  "OBSERVATION",
];

function createAdmissionNumber() {
  return `ADM-${Date.now()}-${Math.floor(Math.random() * 10000)
    .toString()
    .padStart(4, "0")}`;
}

// GET /api/admissions
router.get("/", async (_req, res) => {
  try {
    const admissions = await prisma.admission.findMany({
      include: {
        patient: {
          select: {
            id: true,
            patientNumber: true,
            firstName: true,
            lastName: true,
            gender: true,
            dateOfBirth: true,
          },
        },
        doctor: {
          select: {
            id: true,
            doctorNumber: true,
            firstName: true,
            lastName: true,
            department: true,
            specialization: true,
          },
        },
        bed: {
          select: {
            id: true,
            bedNumber: true,
            status: true,
            ward: {
              select: {
                id: true,
                name: true,
                department: true,
                floor: true,
              },
            },
          },
        },
      },
      orderBy: { admittedAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      count: admissions.length,
      data: admissions,
    });
  } catch (error) {
    console.error("List admissions error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve admissions.",
    });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const admission = await prisma.admission.findUnique({
      where: { id: req.params.id },
      include: {
        patient: true,
        doctor: true,
        bed: { include: { ward: true } },
      },
    });

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found.",
      });
    }

    return res.status(200).json({ success: true, data: admission });
  } catch (error) {
    console.error("Get admission error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve admission.",
    });
  }
});

// POST /api/admissions
router.post("/", async (req, res) => {
  try {
    const {
      patientId,
      doctorId,
      bedId,
      admissionType,
      reason,
      expectedStay,
    } = req.body ?? {};

    if (
      typeof patientId !== "string" ||
      !patientId.trim() ||
      typeof doctorId !== "string" ||
      !doctorId.trim() ||
      typeof bedId !== "string" ||
      !bedId.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Patient, doctor, and bed are required.",
      });
    }

    const normalizedType =
      typeof admissionType === "string"
        ? admissionType.trim().toUpperCase()
        : "PLANNED";

    if (!ADMISSION_TYPES.includes(normalizedType)) {
      return res.status(400).json({
        success: false,
        message: "Invalid admission type.",
      });
    }

    if (
      reason !== undefined &&
      reason !== null &&
      typeof reason !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Reason must be text.",
      });
    }

    if (
      expectedStay !== undefined &&
      expectedStay !== null &&
      typeof expectedStay !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Expected stay must be text.",
      });
    }

    const [patient, doctor, bed] = await Promise.all([
      prisma.patient.findUnique({ where: { id: patientId } }),
      prisma.doctor.findFirst({
        where: { id: doctorId, isActive: true },
      }),
      prisma.bed.findFirst({
        where: {
          id: bedId,
          status: "AVAILABLE",
          ward: { isActive: true },
        },
        include: { ward: true },
      }),
    ]);

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: "Patient not found.",
      });
    }

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Active doctor not found.",
      });
    }

    if (!bed) {
      return res.status(409).json({
        success: false,
        message: "This bed is no longer available. Refresh the bed list.",
      });
    }

    const admission = await prisma.$transaction(
      async (tx) => {
        // Claim the bed only if it is still available.
        const bedClaim = await tx.bed.updateMany({
          where: {
            id: bedId,
            status: "AVAILABLE",
            ward: { isActive: true },
          },
          data: { status: "OCCUPIED" },
        });

        if (bedClaim.count !== 1) {
          throw new Error("BED_NO_LONGER_AVAILABLE");
        }

        return tx.admission.create({
          data: {
            admissionNumber: createAdmissionNumber(),
            patientId,
            doctorId,
            bedId,
            admissionType: normalizedType,
            status: "ADMITTED",
            reason:
              typeof reason === "string" && reason.trim()
                ? reason.trim()
                : null,
            notes:
              typeof expectedStay === "string" &&
              expectedStay.trim()
                ? `Expected length of stay: ${expectedStay.trim()}`
                : null,
          },
          include: {
            patient: {
              select: {
                id: true,
                patientNumber: true,
                firstName: true,
                lastName: true,
              },
            },
            doctor: {
              select: {
                id: true,
                doctorNumber: true,
                firstName: true,
                lastName: true,
                department: true,
              },
            },
            bed: {
              include: {
                ward: true,
              },
            },
          },
        });
      },
      { isolationLevel: "Serializable" }
    );

    return res.status(201).json({
      success: true,
      message: "Patient admitted successfully.",
      data: admission,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "BED_NO_LONGER_AVAILABLE"
    ) {
      return res.status(409).json({
        success: false,
        message: "This bed was just allocated. Please select another bed.",
      });
    }

    console.error("Create admission error:", error);

    const prismaError = error as { code?: string };

    if (prismaError.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Admission number conflict. Please try again.",
      });
    }

    if (prismaError.code === "P2034") {
      return res.status(409).json({
        success: false,
        message: "The bed availability changed. Please try again.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create admission.",
    });
  }
});

router.patch("/:id/status", async (req, res) => {
  const status =
    typeof req.body?.status === "string"
      ? req.body.status.trim().toUpperCase()
      : "";
  const allowedClearances = [
    "medical",
    "summary",
    "nursing",
    "pharmacy",
    "billing",
    "insurance",
  ];

  if (!["DISCHARGE_PENDING", "DISCHARGED"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Status must be DISCHARGE_PENDING or DISCHARGED.",
    });
  }

  const clearances = req.body?.clearances;
  if (
    clearances !== undefined &&
    (typeof clearances !== "object" || clearances === null || Array.isArray(clearances))
  ) {
    return res.status(400).json({
      success: false,
      message: "Clearances must be an object.",
    });
  }

  if (
    status === "DISCHARGED" &&
    (!clearances || allowedClearances.some((key) => clearances[key] !== true))
  ) {
    return res.status(400).json({
      success: false,
      message: "Complete all discharge clearances before discharge.",
    });
  }

  if (req.body?.reason !== undefined && typeof req.body.reason !== "string") {
    return res.status(400).json({ success: false, message: "Reason must be text." });
  }
  if (req.body?.notes !== undefined && typeof req.body.notes !== "string") {
    return res.status(400).json({ success: false, message: "Notes must be text." });
  }

  try {
    const existing = await prisma.admission.findUnique({
      where: { id: req.params.id },
      select: { id: true, bedId: true, status: true },
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: "Admission not found." });
    }

    if (existing.status === "DISCHARGED") {
      return res.status(409).json({
        success: false,
        message: "This admission has already been discharged.",
      });
    }

    if (status === "DISCHARGED" && existing.status !== "DISCHARGE_PENDING") {
      return res.status(409).json({
        success: false,
        message: "Start the discharge request before completing discharge.",
      });
    }

    const serializedNotes = JSON.stringify({
      dischargeNotes: req.body.notes ?? "",
      clearances: clearances ?? {},
    });
    const admission = await prisma.$transaction(async (tx) => {
      if (status === "DISCHARGED") {
        const bedUpdate = await tx.bed.updateMany({
          where: { id: existing.bedId, status: "OCCUPIED" },
          data: { status: "CLEANING" },
        });
        if (bedUpdate.count !== 1) {
          throw new Error("BED_STATUS_CHANGED");
        }
      }

      return tx.admission.update({
        where: { id: existing.id },
        data: {
          status,
          reason:
            typeof req.body.reason === "string" && req.body.reason.trim()
              ? req.body.reason.trim()
              : undefined,
          notes: serializedNotes,
          dischargedAt: status === "DISCHARGED" ? new Date() : null,
        },
        include: {
          patient: true,
          doctor: true,
          bed: { include: { ward: true } },
        },
      });
    });

    return res.status(200).json({
      success: true,
      message: status === "DISCHARGED" ? "Patient discharged successfully." : "Discharge request started.",
      data: admission,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "BED_STATUS_CHANGED") {
      return res.status(409).json({
        success: false,
        message: "The bed status changed. Refresh the admission and try again.",
      });
    }

    console.error("Update admission status error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update admission status.",
    });
  }
});

export default router;
