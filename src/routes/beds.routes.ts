
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

const BED_STATUSES = [
  "AVAILABLE",
  "OCCUPIED",
  "CLEANING",
  "MAINTENANCE",
] as const;

type BedStatus = (typeof BED_STATUSES)[number];

// GET /api/beds?wardId=...&status=AVAILABLE
router.get("/", async (req, res) => {
  try {
    const wardId =
      typeof req.query.wardId === "string"
        ? req.query.wardId.trim()
        : "";

    const status =
      typeof req.query.status === "string"
        ? req.query.status.trim().toUpperCase()
        : "";

    if (
      status &&
      !BED_STATUSES.includes(status as BedStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: `Invalid bed status. Allowed values: ${BED_STATUSES.join(", ")}.`,
      });
    }

    const beds = await prisma.bed.findMany({
      where: {
        ...(wardId ? { wardId } : {}),
        ...(status ? { status } : {}),
        ward: { isActive: true },
      },
      include: {
        ward: {
          select: {
            id: true,
            name: true,
            department: true,
            floor: true,
          },
        },
        admissions: {
          where: {
            status: {
              in: ["ADMITTED", "DISCHARGE_PENDING"],
            },
          },
          select: {
            id: true,
            admissionNumber: true,
            status: true,
            admittedAt: true,
            patient: {
              select: {
                id: true,
                patientNumber: true,
                firstName: true,
                lastName: true,
              },
            },
          },
          orderBy: { admittedAt: "desc" },
          take: 1,
        },
      },
      orderBy: [
        { ward: { name: "asc" } },
        { bedNumber: "asc" },
      ],
    });

    return res.status(200).json({
      success: true,
      count: beds.length,
      data: beds,
    });
  } catch (error) {
    console.error("List beds error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve beds.",
    });
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const bed = await prisma.bed.findUnique({
      where: { id: req.params.id },
      include: { ward: true },
    });
    if (!bed) return res.status(404).json({ success: false, message: "Bed not found." });
    return res.json({ success: true, data: bed });
  } catch (error) {
    return next(error);
  }
});

// POST /api/beds
router.post("/", async (req, res) => {
  try {
    const { wardId, bedNumber, notes } = req.body ?? {};

    if (
      typeof wardId !== "string" ||
      !wardId.trim() ||
      typeof bedNumber !== "string" ||
      !bedNumber.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Ward and bed number are required.",
      });
    }

    const ward = await prisma.ward.findFirst({
      where: {
        id: wardId.trim(),
        isActive: true,
      },
      select: { id: true },
    });

    if (!ward) {
      return res.status(404).json({
        success: false,
        message: "Active ward not found.",
      });
    }

    const bed = await prisma.bed.create({
      data: {
        wardId: ward.id,
        bedNumber: bedNumber.trim(),
        status: "AVAILABLE",
        notes:
          typeof notes === "string" && notes.trim()
            ? notes.trim()
            : null,
      },
      include: {
        ward: {
          select: {
            id: true,
            name: true,
            department: true,
          },
        },
      },
    });

    return res.status(201).json({
      success: true,
      message: "Bed created successfully.",
      data: bed,
    });
  } catch (error) {
    const prismaError = error as { code?: string };

    if (prismaError.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "This bed number already exists in the selected ward.",
      });
    }

    if (prismaError.code === "P2003") {
      return res.status(400).json({
        success: false,
        message: "The selected ward is invalid.",
      });
    }

    console.error("Create bed error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create bed.",
    });
  }
});

// PATCH /api/beds/:id/status
// OCCUPIED is managed by the admission workflow.
router.patch("/:id/status", async (req, res) => {
  try {
    const status =
      typeof req.body?.status === "string"
        ? req.body.status.trim().toUpperCase()
        : "";

    if (
      !["AVAILABLE", "CLEANING", "MAINTENANCE"].includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Manual bed status must be AVAILABLE, CLEANING, or MAINTENANCE.",
      });
    }

    const bed = await prisma.bed.findUnique({
      where: { id: req.params.id },
      include: {
        admissions: {
          where: {
            status: {
              in: ["ADMITTED", "DISCHARGE_PENDING"],
            },
          },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!bed) {
      return res.status(404).json({
        success: false,
        message: "Bed not found.",
      });
    }

    if (
      bed.status === "OCCUPIED" ||
      bed.admissions.length > 0
    ) {
      return res.status(409).json({
        success: false,
        message:
          "This bed has an active admission. Discharge the patient first.",
      });
    }

    const updatedBed = await prisma.bed.update({
      where: { id: bed.id },
      data: { status },
      include: {
        ward: {
          select: {
            id: true,
            name: true,
            department: true,
          },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Bed status updated successfully.",
      data: updatedBed,
    });
  } catch (error) {
    console.error("Update bed status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update bed status.",
    });
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const bed = await prisma.bed.findUnique({
      where: { id: req.params.id },
      include: {
        admissions: {
          where: { status: { in: ["ADMITTED", "DISCHARGE_PENDING"] } },
          select: { id: true },
          take: 1,
        },
      },
    });
    if (!bed) return res.status(404).json({ success: false, message: "Bed not found." });

    const data: { wardId?: string; bedNumber?: string; notes?: string | null } = {};
    if (body.bedNumber !== undefined) {
      if (typeof body.bedNumber !== "string" || !body.bedNumber.trim()) {
        return res.status(400).json({ success: false, message: "bedNumber must be a non-empty string." });
      }
      data.bedNumber = body.bedNumber.trim();
    }
    if (body.wardId !== undefined) {
      if (typeof body.wardId !== "string" || !body.wardId.trim()) {
        return res.status(400).json({ success: false, message: "wardId must be a non-empty string." });
      }
      const ward = await prisma.ward.findFirst({ where: { id: body.wardId.trim(), isActive: true }, select: { id: true } });
      if (!ward) return res.status(404).json({ success: false, message: "Active ward not found." });
      data.wardId = ward.id;
    }
    if (body.notes !== undefined) {
      if (body.notes !== null && typeof body.notes !== "string") {
        return res.status(400).json({ success: false, message: "notes must be text or null." });
      }
      data.notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
    }
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ success: false, message: "Provide bedNumber, wardId, or notes to update." });
    }
    if ((data.wardId !== undefined || data.bedNumber !== undefined) && (bed.status === "OCCUPIED" || bed.admissions.length > 0)) {
      return res.status(409).json({ success: false, message: "An occupied bed cannot be moved or renumbered." });
    }

    const updated = await prisma.bed.update({ where: { id: bed.id }, data, include: { ward: true } });
    return res.json({ success: true, data: updated });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2002") return res.status(409).json({ success: false, message: "This bed number already exists in the selected ward." });
    if (code === "P2003") return res.status(400).json({ success: false, message: "The selected ward is invalid." });
    return next(error);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    await prisma.bed.delete({ where: { id: req.params.id } });
    return res.json({ success: true, message: "Bed deleted." });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2025") return res.status(404).json({ success: false, message: "Bed not found." });
    if (code === "P2003") return res.status(409).json({ success: false, message: "Beds referenced by admission history cannot be deleted." });
    return next(error);
  }
});

export default router;
