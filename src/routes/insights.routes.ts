import { Prisma } from "../generated/prisma/client.js";
import { Router } from "express";
import { prisma } from "../config/prisma.js";

function readJsonAmount(value: Prisma.JsonValue, key: string): number {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return 0;
  const amount = Number(value[key] ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

export function createInsightsRouter(kind: "dashboard" | "capacity" | "reports") {
  const router = Router();

  router.get("/", async (_req, res, next) => {
    try {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const startOfTomorrow = new Date(startOfDay);
      startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);
      const reportStart = new Date(startOfDay);
      reportStart.setDate(1);
      reportStart.setMonth(reportStart.getMonth() - 5);

      const [
        patientCount,
        doctorCount,
        appointmentCount,
        admissionsToday,
        dischargesToday,
        surgeriesToday,
        activeAdmissions,
        dischargePending,
        wardCount,
        availableBeds,
        occupiedBeds,
        cleaningBeds,
        maintenanceBeds,
        emergencyRecords,
        waitingOpd,
        pendingLabOrders,
        recentAdmissions,
        recentActivity,
        todaysAppointments,
        patientsForReport,
        admissionsForReport,
        invoicesForReport,
      ] = await Promise.all([
        prisma.patient.count(),
        prisma.doctor.count({ where: { isActive: true } }),
        prisma.appointment.count({ where: { scheduledAt: { gte: startOfDay, lt: startOfTomorrow } } }),
        prisma.admission.count({ where: { admittedAt: { gte: startOfDay, lt: startOfTomorrow } } }),
        prisma.admission.count({ where: { dischargedAt: { gte: startOfDay, lt: startOfTomorrow } } }),
        prisma.moduleRecord.count({ where: { module: "ot", createdAt: { gte: startOfDay, lt: startOfTomorrow } } }),
        prisma.admission.count({ where: { status: { in: ["ADMITTED", "DISCHARGE_PENDING"] } } }),
        prisma.admission.count({ where: { status: "DISCHARGE_PENDING" } }),
        prisma.ward.count({ where: { isActive: true } }),
        prisma.bed.count({ where: { status: "AVAILABLE", ward: { isActive: true } } }),
        prisma.bed.count({ where: { status: "OCCUPIED", ward: { isActive: true } } }),
        prisma.bed.count({ where: { status: "CLEANING", ward: { isActive: true } } }),
        prisma.bed.count({ where: { status: "MAINTENANCE", ward: { isActive: true } } }),
        prisma.moduleRecord.findMany({ where: { module: "emergency" }, select: { status: true } }),
        prisma.moduleRecord.count({ where: { module: "opd", status: "WAITING" } }),
        prisma.moduleRecord.count({ where: { module: "laboratory", status: { in: ["OPEN", "PENDING", "WAITING"] } } }),
        prisma.admission.findMany({
          where: { status: { in: ["ADMITTED", "DISCHARGE_PENDING"] } },
          include: {
            patient: { select: { firstName: true, lastName: true } },
            doctor: { select: { department: true } },
            bed: { select: { bedNumber: true, ward: { select: { name: true } } } },
          },
          orderBy: { admittedAt: "desc" },
          take: 5,
        }),
        prisma.moduleRecord.findMany({
          where: { module: "audit-logs" },
          orderBy: { createdAt: "desc" },
          take: 4,
        }),
        prisma.appointment.findMany({
          where: { scheduledAt: { gte: startOfDay, lt: startOfTomorrow } },
          select: { doctor: { select: { department: true } } },
        }),
        prisma.patient.findMany({
          where: { createdAt: { gte: reportStart } },
          select: { createdAt: true },
        }),
        prisma.admission.findMany({
          where: { admittedAt: { gte: reportStart } },
          select: { admittedAt: true },
        }),
        prisma.moduleRecord.findMany({
          where: { module: "billing", createdAt: { gte: reportStart } },
          select: { createdAt: true, data: true },
        }),
      ]);

      const departmentCounts = new Map<string, number>();
      for (const appointment of todaysAppointments) {
        const department = appointment.doctor.department;
        departmentCounts.set(department, (departmentCounts.get(department) ?? 0) + 1);
      }
      const departments = [...departmentCounts]
        .map(([name, visits]) => ({ name, visits }))
        .sort((left, right) => right.visits - left.visits);
      const emergencyCases = emergencyRecords.filter(
        (record) => !["CLOSED", "DISCHARGED"].includes(record.status.toUpperCase()),
      ).length;
      const monthBuckets = Array.from({ length: 6 }, (_, index) => {
        const date = new Date(reportStart);
        date.setMonth(reportStart.getMonth() + index);
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
        return {
          key,
          month: date.toLocaleString("en-IN", { month: "short" }),
          patients: 0,
          admissions: 0,
          revenue: 0,
        };
      });
      const monthsByKey = new Map(monthBuckets.map((month) => [month.key, month]));
      const monthKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
      for (const patient of patientsForReport) {
        const month = monthsByKey.get(monthKey(patient.createdAt));
        if (month) month.patients++;
      }
      for (const admission of admissionsForReport) {
        const month = monthsByKey.get(monthKey(admission.admittedAt));
        if (month) month.admissions++;
      }
      let outstandingBilling = 0;
      for (const invoice of invoicesForReport) {
        if (typeof invoice.data === "object" && invoice.data !== null && !Array.isArray(invoice.data)) {
          if (invoice.data.recordType !== "invoice") continue;
          const month = monthsByKey.get(monthKey(invoice.createdAt));
          if (month) month.revenue += readJsonAmount(invoice.data, "totalAmount");
          outstandingBilling += readJsonAmount(invoice.data, "balanceAmount");
        }
      }

      const data = {
        patients: patientCount,
        activeDoctors: doctorCount,
        appointmentsToday: appointmentCount,
        admissionsToday,
        dischargesToday,
        surgeriesToday,
        activeAdmissions,
        emergencyCases,
        criticalEmergencyCases: emergencyRecords.filter(
          (record) => record.status.toUpperCase() === "CRITICAL",
        ).length,
        waitingOpd,
        activeWards: wardCount,
        beds: {
          available: availableBeds,
          occupied: occupiedBeds,
          cleaning: cleaningBeds,
          maintenance: maintenanceBeds,
          total: availableBeds + occupiedBeds + cleaningBeds + maintenanceBeds,
        },
        operationalAlerts: {
          dischargePending,
          bedsCleaning: cleaningBeds,
          labPending: pendingLabOrders,
        },
        recentAdmissions,
        recentActivity,
        departments,
        monthly: monthBuckets.map(({ month, patients, admissions, revenue }) => ({
          month,
          patients,
          admissions,
          revenue,
        })),
        outstandingBilling,
      };

      return res.json({ success: true, generatedAt: new Date().toISOString(), data });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}