
import { Router } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";

const router = Router();

// GET /api/departments — list departments
router.get("/", async (req, res, next) => {
  try {
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    const departments = await prisma.department.findMany({
      where: {
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { code: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
    });

    return res.status(200).json({
      success: true,
      count: departments.length,
      data: departments,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/departments/:id — department details
router.get("/:id", async (req, res, next) => {
  try {
    const department = await prisma.department.findUnique({
      where: { id: req.params.id },
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found.",
      });
    }

    return res.json({ success: true, data: department });
  } catch (error) {
    next(error);
  }
});

// POST /api/departments — create department
router.post("/", async (req, res, next) => {
  try {
    const name =
      typeof req.body.name === "string" ? req.body.name.trim() : "";
    const code =
      typeof req.body.code === "string"
        ? req.body.code.trim().toUpperCase()
        : "";
    const description =
      typeof req.body.description === "string"
        ? req.body.description.trim()
        : "";

    if (!name || !code) {
      return res.status(400).json({
        success: false,
        message: "Department name and code are required.",
      });
    }

    const department = await prisma.department.create({
      data: {
        name,
        code,
        description: description || null,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Department created successfully.",
      data: department,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(409).json({
        success: false,
        message: "A department with this name or code already exists.",
      });
    }

    next(error);
  }
});

// PATCH /api/departments/:id — update department
router.patch("/:id", async (req, res, next) => {
  try {
    const data: Prisma.DepartmentUpdateInput = {};

    if (req.body.name !== undefined) {
      if (
        typeof req.body.name !== "string" ||
        !req.body.name.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Department name cannot be empty.",
        });
      }
      data.name = req.body.name.trim();
    }

    if (req.body.code !== undefined) {
      if (
        typeof req.body.code !== "string" ||
        !req.body.code.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Department code cannot be empty.",
        });
      }
      data.code = req.body.code.trim().toUpperCase();
    }

    if (req.body.description !== undefined) {
      if (
        typeof req.body.description !== "string" &&
        req.body.description !== null
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid department description.",
        });
      }
      data.description =
        typeof req.body.description === "string"
          ? req.body.description.trim() || null
          : null;
    }

    if (req.body.isActive !== undefined) {
      if (typeof req.body.isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isActive must be a boolean.",
        });
      }
      data.isActive = req.body.isActive;
    }

    const department = await prisma.department.update({
      where: { id: req.params.id },
      data,
    });

    return res.json({
      success: true,
      message: "Department updated successfully.",
      data: department,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(409).json({
        success: false,
        message: "A department with this name or code already exists.",
      });
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return res.status(404).json({
        success: false,
        message: "Department not found.",
      });
    }

    next(error);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    await prisma.department.delete({ where: { id: req.params.id } });
    return res.status(200).json({ success: true, message: "Department deleted." });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2025") {
      return res.status(404).json({ success: false, message: "Department not found." });
    }
    return next(error);
  }
});

export default router;
