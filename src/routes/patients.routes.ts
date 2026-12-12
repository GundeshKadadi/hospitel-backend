import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

// Register a patient
router.post("/", async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      dateOfBirth,
      gender,
      phone,
      email,
      bloodGroup,
      address,
      emergencyContact,
      emergencyName,
      emergencyPhone,
      emergencyRelation,
      city,
      state,
      pincode,
      allergies,
      notes,
    } = req.body;

    if (
      typeof firstName !== "string" ||
      !firstName.trim() ||
      typeof lastName !== "string" ||
      !lastName.trim()
    ) {
      res.status(400).json({
        success: false,
        message: "First name and last name are required.",
      });
      return;
    }

    let parsedDate: Date | null = null;

    if (dateOfBirth) {
      parsedDate = new Date(dateOfBirth);

      if (Number.isNaN(parsedDate.getTime())) {
        res.status(400).json({
          success: false,
          message: "Invalid date of birth.",
        });
        return;
      }

      if (parsedDate > new Date()) {
        res.status(400).json({
          success: false,
          message: "Date of birth cannot be in the future.",
        });
        return;
      }
    }

    const patient = await prisma.patient.create({
      data: {
        patientNumber: `HOSP-${Date.now()}`,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        dateOfBirth: parsedDate,
        gender: gender || null,
        phone: phone || null,
        email: email || null,
        bloodGroup: bloodGroup || null,
        address: address || null,
        emergencyContact:
          emergencyContact ||
          [
            emergencyName,
            emergencyPhone,
            emergencyRelation,
          ]
            .filter(Boolean)
            .join(" - ") ||
          null,
        emergencyName: emergencyName || null,
        emergencyPhone: emergencyPhone || null,
        emergencyRelation: emergencyRelation || null,
        city: city || null,
        state: state || null,
        pincode: pincode || null,
        allergies: allergies || null,
        notes: notes || null,
      },
    });

    res.status(201).json({
      success: true,
      message: "Patient registered successfully.",
      data: patient,
    });
  } catch (error) {
    console.error("Patient registration failed:", error);

    res.status(500).json({
      success: false,
      message: "Unable to register patient.",
    });
  }
});

// List patients and search patients
router.get("/", async (req, res) => {
  try {
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    const patients = await prisma.patient.findMany({
      where: search
        ? {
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
              {
                phone: {
                  contains: search,
                },
              },
              {
                email: {
                  contains: search,
                  mode: "insensitive",
                },
              },
            ],
          }
        : undefined,
      orderBy: {
        createdAt: "desc",
      },
    });

    res.status(200).json({
      success: true,
      count: patients.length,
      data: patients,
    });
  } catch (error) {
    console.error("Fetching patients failed:", error);

    res.status(500).json({
      success: false,
      message: "Unable to fetch patients.",
    });
  }
});

// Get a patient by ID
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const patient = await prisma.patient.findUnique({
      where: { id },
    });

    if (!patient) {
      res.status(404).json({
        success: false,
        message: "Patient not found.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: patient,
    });
  } catch (error) {
    console.error("Fetching patient failed:", error);

    res.status(500).json({
      success: false,
      message: "Unable to fetch patient.",
    });
  }
});

// Update a patient
router.patch("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const existingPatient = await prisma.patient.findUnique({
      where: { id },
    });

    if (!existingPatient) {
      res.status(404).json({
        success: false,
        message: "Patient not found.",
      });
      return;
    }

    const allowedFields = [
      "firstName",
      "lastName",
      "dateOfBirth",
      "gender",
      "phone",
      "email",
      "bloodGroup",
      "address",
      "emergencyContact",
      "emergencyName",
      "emergencyPhone",
      "emergencyRelation",
      "city",
      "state",
      "pincode",
      "allergies",
      "notes",
    ] as const;

    const data: Record<string, unknown> = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        data[field] = req.body[field];
      }
    }

    if (typeof data.firstName === "string") {
      data.firstName = data.firstName.trim();

      if (!data.firstName) {
        res.status(400).json({
          success: false,
          message: "First name cannot be empty.",
        });
        return;
      }
    }

    if (typeof data.lastName === "string") {
      data.lastName = data.lastName.trim();

      if (!data.lastName) {
        res.status(400).json({
          success: false,
          message: "Last name cannot be empty.",
        });
        return;
      }
    }

    if (data.dateOfBirth !== undefined) {
      if (data.dateOfBirth === null || data.dateOfBirth === "") {
        data.dateOfBirth = null;
      } else {
        const parsedDate = new Date(String(data.dateOfBirth));

        if (Number.isNaN(parsedDate.getTime())) {
          res.status(400).json({
            success: false,
            message: "Invalid date of birth.",
          });
          return;
        }

        if (parsedDate > new Date()) {
          res.status(400).json({
            success: false,
            message: "Date of birth cannot be in the future.",
          });
          return;
        }

        data.dateOfBirth = parsedDate;
      }
    }

    const updatedPatient = await prisma.patient.update({
      where: { id },
      data: data as any,
    });

    res.status(200).json({
      success: true,
      message: "Patient updated successfully.",
      data: updatedPatient,
    });
  } catch (error) {
    console.error("Updating patient failed:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update patient.",
    });
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    await prisma.patient.delete({ where: { id: req.params.id } });
    return res.status(200).json({ success: true, message: "Patient deleted." });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2025") {
      return res.status(404).json({ success: false, message: "Patient not found." });
    }
    if (code === "P2003") {
      return res.status(409).json({ success: false, message: "Patient records are linked to appointments or admissions and cannot be deleted." });
    }
    return next(error);
  }
});

export default router;
