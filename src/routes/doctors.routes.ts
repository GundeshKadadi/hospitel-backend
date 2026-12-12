
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

function createDoctorNumber() {
  return `DOC-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

// GET /api/doctors?search=&department=
router.get("/", async (req, res) => {
  try {
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    const department =
      typeof req.query.department === "string"
        ? req.query.department.trim()
        : "";

    const doctors = await prisma.doctor.findMany({
      where: {
        ...(department
          ? { department: { equals: department, mode: "insensitive" as const } }
          : {}),
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: "insensitive" as const } },
                { lastName: { contains: search, mode: "insensitive" as const } },
                { doctorNumber: { contains: search, mode: "insensitive" as const } },
                { specialization: { contains: search, mode: "insensitive" as const } },
                { department: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });

    return res.status(200).json({
      success: true,
      count: doctors.length,
      data: doctors,
    });
  } catch (error) {
    console.error("List doctors error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve doctors.",
    });
  }
});

// POST /api/doctors
router.post("/", async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      specialization,
      department,
      qualification,
      phone,
      email,
      consultationFee,
      availability,
      yearsOfExperience,
    } = req.body ?? {};

    if (
      typeof firstName !== "string" ||
      !firstName.trim() ||
      typeof lastName !== "string" ||
      !lastName.trim() ||
      typeof specialization !== "string" ||
      !specialization.trim() ||
      typeof department !== "string" ||
      !department.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          "First name, last name, specialization, and department are required.",
      });
    }

    const normalizedEmail =
      typeof email === "string" && email.trim()
        ? email.trim().toLowerCase()
        : null;

    if (
      consultationFee !== undefined &&
      consultationFee !== null &&
      (!Number.isFinite(Number(consultationFee)) ||
        Number(consultationFee) < 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Consultation fee must be a valid non-negative number.",
      });
    }

    if (
      yearsOfExperience !== undefined &&
      yearsOfExperience !== null &&
      (!Number.isInteger(Number(yearsOfExperience)) ||
        Number(yearsOfExperience) < 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Years of experience must be a non-negative integer.",
      });
    }

    const doctor = await prisma.doctor.create({
      data: {
        doctorNumber: createDoctorNumber(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        specialization: specialization.trim(),
        department: department.trim(),
        qualification:
          typeof qualification === "string" && qualification.trim()
            ? qualification.trim()
            : null,
        phone:
          typeof phone === "string" && phone.trim()
            ? phone.trim()
            : null,
        email: normalizedEmail,
        consultationFee:
          consultationFee === undefined || consultationFee === null
            ? null
            : Number(consultationFee),
        availability:
          typeof availability === "string" && availability.trim()
            ? availability.trim().toUpperCase()
            : "AVAILABLE",
        yearsOfExperience:
          yearsOfExperience === undefined || yearsOfExperience === null
            ? null
            : Number(yearsOfExperience),
      },
    });

    return res.status(201).json({
      success: true,
      message: "Doctor registered successfully.",
      data: doctor,
    });
  } catch (error) {
    console.error("Create doctor error:", error);

    const prismaError = error as { code?: string };

    if (prismaError.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "A doctor with this email or doctor number already exists.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to register doctor.",
    });
  }
});

// GET /api/doctors/:id
router.get("/:id", async (req, res) => {
  try {
    const doctor = await prisma.doctor.findUnique({
      where: { id: req.params.id },
    });

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    return res.status(200).json({
      success: true,
      data: doctor,
    });
  } catch (error) {
    console.error("Get doctor error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve doctor.",
    });
  }
});

// PATCH /api/doctors/:id
router.patch("/:id", async (req, res) => {
  try {
    const existingDoctor = await prisma.doctor.findUnique({
      where: { id: req.params.id },
    });

    if (!existingDoctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    const {
      firstName,
      lastName,
      specialization,
      department,
      qualification,
      phone,
      email,
      consultationFee,
      availability,
      yearsOfExperience,
      isActive,
    } = req.body ?? {};

    const data: {
      firstName?: string;
      lastName?: string;
      specialization?: string;
      department?: string;
      qualification?: string | null;
      phone?: string | null;
      email?: string | null;
      consultationFee?: number | null;
      availability?: string;
      yearsOfExperience?: number | null;
      isActive?: boolean;
    } = {};

    for (const [field, value] of Object.entries({
      firstName,
      lastName,
      specialization,
      department,
    })) {
      if (value !== undefined) {
        if (typeof value !== "string" || !value.trim()) {
          return res.status(400).json({
            success: false,
            message: `${field} must be a non-empty string.`,
          });
        }

        if (field === "firstName") data.firstName = value.trim();
        if (field === "lastName") data.lastName = value.trim();
        if (field === "specialization") data.specialization = value.trim();
        if (field === "department") data.department = value.trim();
      }
    }

    if (qualification !== undefined) {
      data.qualification =
        typeof qualification === "string" && qualification.trim()
          ? qualification.trim()
          : null;
    }

    if (phone !== undefined) {
      data.phone =
        typeof phone === "string" && phone.trim()
          ? phone.trim()
          : null;
    }

    if (email !== undefined) {
      data.email =
        typeof email === "string" && email.trim()
          ? email.trim().toLowerCase()
          : null;
    }

    if (consultationFee !== undefined) {
      if (
        consultationFee !== null &&
        (!Number.isFinite(Number(consultationFee)) ||
          Number(consultationFee) < 0)
      ) {
        return res.status(400).json({
          success: false,
          message: "Consultation fee must be a valid non-negative number.",
        });
      }

      data.consultationFee =
        consultationFee === null ? null : Number(consultationFee);
    }

    if (availability !== undefined) {
      if (typeof availability !== "string" || !availability.trim()) {
        return res.status(400).json({
          success: false,
          message: "Availability must be a non-empty string.",
        });
      }

      data.availability = availability.trim().toUpperCase();
    }

    if (yearsOfExperience !== undefined) {
      if (
        yearsOfExperience !== null &&
        (!Number.isInteger(Number(yearsOfExperience)) ||
          Number(yearsOfExperience) < 0)
      ) {
        return res.status(400).json({
          success: false,
          message: "Years of experience must be a non-negative integer.",
        });
      }

      data.yearsOfExperience =
        yearsOfExperience === null ? null : Number(yearsOfExperience);
    }

    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isActive must be a boolean.",
        });
      }

      data.isActive = isActive;
    }

    const doctor = await prisma.doctor.update({
      where: { id: req.params.id },
      data,
    });

    return res.status(200).json({
      success: true,
      message: "Doctor updated successfully.",
      data: doctor,
    });
  } catch (error) {
    console.error("Update doctor error:", error);

    const prismaError = error as { code?: string };

    if (prismaError.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "A doctor with this email already exists.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to update doctor.",
    });
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    await prisma.doctor.delete({ where: { id: req.params.id } });
    return res.status(200).json({ success: true, message: "Doctor deleted." });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2025") {
      return res.status(404).json({ success: false, message: "Doctor not found." });
    }
    if (code === "P2003") {
      return res.status(409).json({ success: false, message: "Doctor records are linked to appointments or admissions and cannot be deleted." });
    }
    return next(error);
  }
});

export default router;
