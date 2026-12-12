import express, { ErrorRequestHandler } from "express";
import cors from "cors";

import healthRoutes from "./routes/health.routes.js";
import patientRoutes from "./routes/patients.routes.js";
import doctorRoutes from "./routes/doctors.routes.js";
import appointmentRoutes from "./routes/appointments.routes.js";
import admissionRoutes from "./routes/admissions.routes.js";
import wardRoutes from "./routes/wards.routes.js";
import bedRoutes from "./routes/beds.routes.js";
import departmentRoutes from "./routes/departments.routes.js";
import { createInsightsRouter } from "./routes/insights.routes.js";
import { createModuleRecordsRouter } from "./routes/module-records.routes.js";
import billingRoutes from "./routes/billing.routes.js";
import inventoryRoutes from "./routes/inventory.routes.js";
import pharmacyRoutes from "./routes/pharmacy.routes.js";
import authRoutes from "./routes/auth.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import portalRoutes from "./routes/portal.routes.js";
import { requireRoles } from "./middleware/auth.middleware.js";
const app = express();

app.disable("x-powered-by");

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    credentials: true,
  })
);

app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Hospital OS API is running",
  });
});

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/ai", requireRoles("ADMIN", "STAFF", "DOCTOR", "NURSE"), aiRoutes);
app.use("/api/portal", portalRoutes);
const clinicalRoles = ["ADMIN", "STAFF", "DOCTOR", "NURSE", "RECEPTIONIST"] as const;
const managementRoles = ["ADMIN", "STAFF"] as const;
const moduleRoles: Record<string, readonly string[]> = {
  "ai-copilot": ["ADMIN", "STAFF", "DOCTOR", "NURSE"],
  opd: clinicalRoles,
  emergency: clinicalRoles,
  nursing: ["ADMIN", "STAFF", "NURSE"],
  laboratory: ["ADMIN", "STAFF", "DOCTOR", "NURSE", "LAB_TECHNICIAN"],
  pharmacy: ["ADMIN", "STAFF", "DOCTOR", "PHARMACIST"],
  radiology: ["ADMIN", "STAFF", "DOCTOR", "LAB_TECHNICIAN"],
  ot: ["ADMIN", "STAFF", "DOCTOR", "NURSE"],
  billing: ["ADMIN", "STAFF", "RECEPTIONIST"],
  insurance: ["ADMIN", "STAFF", "RECEPTIONIST"],
  inventory: ["ADMIN", "STAFF", "PHARMACIST"],
  discharge: clinicalRoles,
  alerts: clinicalRoles,
  staff: managementRoles,
  roles: managementRoles,
  settings: managementRoles,
  "audit-logs": managementRoles,
};

app.use("/api/patients", requireRoles(...clinicalRoles, "PHARMACIST", "LAB_TECHNICIAN"), patientRoutes);
app.use("/api/doctors", requireRoles(...clinicalRoles, "PHARMACIST", "LAB_TECHNICIAN"), doctorRoutes);
app.use("/api/appointments", requireRoles(...clinicalRoles), appointmentRoutes);
app.use("/api/admissions", requireRoles(...clinicalRoles), admissionRoutes);
app.use("/api/wards", requireRoles(...clinicalRoles), wardRoutes);
app.use("/api/beds", requireRoles(...clinicalRoles), bedRoutes);
app.use("/api/departments", requireRoles(...clinicalRoles), departmentRoutes);

app.use("/api/dashboard", requireRoles(...managementRoles), createInsightsRouter("dashboard"));
app.use("/api/capacity", requireRoles(...clinicalRoles), createInsightsRouter("capacity"));
app.use("/api/reports", requireRoles(...managementRoles), createInsightsRouter("reports"));
app.use("/api/billing", requireRoles("ADMIN", "STAFF", "RECEPTIONIST"), billingRoutes);
app.use("/api/inventory", requireRoles("ADMIN", "STAFF", "PHARMACIST"), inventoryRoutes);
app.use("/api/pharmacy", requireRoles("ADMIN", "STAFF", "DOCTOR", "PHARMACIST"), pharmacyRoutes);

const recordModules = [
  "ai-copilot",
  "opd",
  "emergency",
  "nursing",
  "laboratory",
  "pharmacy",
  "radiology",
  "ot",
  "billing",
  "insurance",
  "inventory",
  "discharge",
  "alerts",
  "staff",
  "roles",
  "settings",
  "audit-logs",
] as const;

for (const module of recordModules) {
  app.use(`/api/${module}`, requireRoles(...(moduleRoles[module] ?? managementRoles)), createModuleRecordsRouter(module));
}

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

const errorHandler: ErrorRequestHandler = (
  error,
  _req,
  res,
  _next
) => {
  console.error("API Error:", error);

  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

app.use(errorHandler);

export default app;