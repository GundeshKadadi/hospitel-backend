import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

// Check whether the API is running
router.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    service: "hospital-os-api",
    message: "Hospital OS API is healthy",
    timestamp: new Date().toISOString(),
  });
});

// Check whether PostgreSQL is connected
router.get("/db", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      success: true,
      database: "connected",
      message: "PostgreSQL connection successful",
    });
  } catch (error) {
    console.error("Database health check failed:", error);

    res.status(503).json({
      success: false,
      database: "disconnected",
      message: "Database connection failed",
    });
  }
});

export default router;