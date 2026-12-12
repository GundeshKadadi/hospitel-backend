
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

// GET /api/wards
router.get("/", async (_req, res) => {
  try {
    const wards = await prisma.ward.findMany({
      where: { isActive: true },
      include: {
        beds: {
          select: {
            id: true,
            bedNumber: true,
            status: true,
          },
        },
      },
      orderBy: { name: "asc" },
    });

    const data = wards.map((ward) => {
      const totalBeds = ward.beds.length;
      const occupiedBeds = ward.beds.filter(
        (bed) => bed.status === "OCCUPIED"
      ).length;
      const cleaningBeds = ward.beds.filter(
        (bed) => bed.status === "CLEANING"
      ).length;
      const maintenanceBeds = ward.beds.filter(
        (bed) => bed.status === "MAINTENANCE"
      ).length;

      return {
        ...ward,
        totalBeds,
        occupiedBeds,
        availableBeds: ward.beds.filter(
          (bed) => bed.status === "AVAILABLE"
        ).length,
        cleaningBeds,
        maintenanceBeds,
        occupancyPercentage:
          totalBeds > 0
            ? Math.round((occupiedBeds / totalBeds) * 100)
            : 0,
      };
    });

    return res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    console.error("List wards error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve wards.",
    });
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const ward = await prisma.ward.findUnique({
      where: { id: req.params.id },
      include: { beds: true },
    });
    if (!ward) return res.status(404).json({ success: false, message: "Ward not found." });
    return res.json({ success: true, data: ward });
  } catch (error) {
    return next(error);
  }
});

// POST /api/wards
router.post("/", async (req, res) => {
  try {
    const { name, department, floor } = req.body ?? {};

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof department !== "string" ||
      !department.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Ward name and department are required.",
      });
    }

    const ward = await prisma.ward.create({
      data: {
        name: name.trim(),
        department: department.trim(),
        floor:
          typeof floor === "string" && floor.trim()
            ? floor.trim()
            : null,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Ward created successfully.",
      data: ward,
    });
  } catch (error) {
    const prismaError = error as { code?: string };

    if (prismaError.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "A ward with this name already exists.",
      });
    }

    console.error("Create ward error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create ward.",
    });
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const data: { name?: string; department?: string; floor?: string | null; isActive?: boolean } = {};
    for (const field of ["name", "department"] as const) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== "string" || !body[field].trim()) {
          return res.status(400).json({ success: false, message: `${field} must be a non-empty string.` });
        }
        data[field] = body[field].trim();
      }
    }
    if (body.floor !== undefined) {
      if (body.floor !== null && typeof body.floor !== "string") {
        return res.status(400).json({ success: false, message: "floor must be text or null." });
      }
      data.floor = typeof body.floor === "string" ? body.floor.trim() || null : null;
    }
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") {
        return res.status(400).json({ success: false, message: "isActive must be a boolean." });
      }
      if (!body.isActive) {
        const activeAdmissions = await prisma.admission.count({
          where: { bed: { wardId: req.params.id }, status: { in: ["ADMITTED", "DISCHARGE_PENDING"] } },
        });
        if (activeAdmissions > 0) {
          return res.status(409).json({ success: false, message: "Ward has active admissions and cannot be deactivated." });
        }
      }
      data.isActive = body.isActive;
    }
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ success: false, message: "Provide at least one ward field to update." });
    }
    const ward = await prisma.ward.update({ where: { id: req.params.id }, data });
    return res.json({ success: true, data: ward });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2025") return res.status(404).json({ success: false, message: "Ward not found." });
    if (code === "P2002") return res.status(409).json({ success: false, message: "A ward with this name already exists." });
    return next(error);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const ward = await prisma.ward.findUnique({ where: { id: req.params.id }, select: { id: true, isActive: true } });
    if (!ward) return res.status(404).json({ success: false, message: "Ward not found." });
    const activeAdmissions = await prisma.admission.count({
      where: { bed: { wardId: ward.id }, status: { in: ["ADMITTED", "DISCHARGE_PENDING"] } },
    });
    if (activeAdmissions > 0) {
      return res.status(409).json({ success: false, message: "Ward has active admissions and cannot be deactivated." });
    }
    const updated = await prisma.ward.update({ where: { id: ward.id }, data: { isActive: false } });
    return res.json({ success: true, message: "Ward deactivated.", data: updated });
  } catch (error) {
    return next(error);
  }
});

export default router;
