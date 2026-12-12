import { Prisma } from "../generated/prisma/client.js";
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

function isJsonObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

router.post("/dispense", async (req, res, next) => {
  const prescriptionRecordId = typeof req.body?.prescriptionRecordId === "string"
    ? req.body.prescriptionRecordId.trim()
    : "";
  const medicines = req.body?.medicines;
  if (!prescriptionRecordId || !Array.isArray(medicines) || medicines.length === 0) {
    return res.status(400).json({ success: false, message: "Prescription and medicine quantities are required." });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const prescription = await tx.moduleRecord.findFirst({
        where: { id: prescriptionRecordId, module: "pharmacy" },
      });
      if (!prescription || !isJsonObject(prescription.data)) {
        throw new Error("PRESCRIPTION_NOT_FOUND");
      }
      if (prescription.status === "DISPENSED") {
        throw new Error("PRESCRIPTION_ALREADY_DISPENSED");
      }

      const dispensed = [];
      for (const entry of medicines) {
        if (!isJsonObject(entry)) throw new Error("INVALID_MEDICINE_QUANTITY");
        const inventoryRecordId = typeof entry.inventoryRecordId === "string" ? entry.inventoryRecordId : "";
        const quantity = Number(entry.quantity);
        if (!inventoryRecordId || !Number.isFinite(quantity) || quantity <= 0) {
          throw new Error("INVALID_MEDICINE_QUANTITY");
        }

        const inventoryRecord = await tx.moduleRecord.findFirst({
          where: { id: inventoryRecordId, module: "inventory" },
        });
        if (!inventoryRecord || !isJsonObject(inventoryRecord.data) || inventoryRecord.data.recordType !== "item") {
          throw new Error("MEDICINE_NOT_FOUND");
        }

        const currentStock = Number(inventoryRecord.data.currentStock ?? 0);
        if (!Number.isFinite(currentStock) || currentStock < quantity) {
          throw new Error("INSUFFICIENT_STOCK");
        }
        const nextStock = currentStock - quantity;
        const reorderLevel = Number(inventoryRecord.data.reorderLevel ?? 0);
        const nextStatus = nextStock <= 0 ? "OUT_OF_STOCK" : nextStock <= reorderLevel ? "LOW_STOCK" : "IN_STOCK";
        await tx.moduleRecord.update({
          where: { id: inventoryRecord.id },
          data: {
            status: nextStatus,
            data: { ...inventoryRecord.data, currentStock: nextStock },
          },
        });

        const itemName = typeof inventoryRecord.data.name === "string" ? inventoryRecord.data.name : inventoryRecord.title;
        const transactionNumber = `TXN-${Date.now()}-${dispensed.length + 1}`;
        await tx.moduleRecord.create({
          data: {
            module: "inventory",
            title: transactionNumber,
            status: "RECORDED",
            data: {
              recordType: "transaction",
              type: "STOCK_OUT",
              inventoryRecordId: inventoryRecord.id,
              prescriptionRecordId: prescription.id,
              item: itemName,
              quantity,
              unit: typeof inventoryRecord.data.unit === "string" ? inventoryRecord.data.unit : "Units",
              reference: prescription.title,
              recordedAt: new Date().toISOString(),
              user: "Pharmacy",
            },
          },
        });
        dispensed.push({ inventoryRecordId: inventoryRecord.id, item: itemName, quantity, remainingStock: nextStock });
      }

      const updatedPrescription = await tx.moduleRecord.update({
        where: { id: prescription.id },
        data: {
          status: "DISPENSED",
          data: { ...prescription.data, status: "DISPENSED", dispensedAt: new Date().toISOString(), dispensed },
        },
      });
      return { prescription: updatedPrescription, dispensed };
    }, { isolationLevel: "Serializable" });

    return res.status(200).json({ success: true, message: "Prescription dispensed and stock updated.", data: result });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "PRESCRIPTION_NOT_FOUND") {
        return res.status(404).json({ success: false, message: "Prescription not found." });
      }
      if (error.message === "PRESCRIPTION_ALREADY_DISPENSED") {
        return res.status(409).json({ success: false, message: "Prescription has already been dispensed." });
      }
      if (error.message === "MEDICINE_NOT_FOUND") {
        return res.status(404).json({ success: false, message: "An inventory medicine was not found." });
      }
      if (error.message === "INSUFFICIENT_STOCK") {
        return res.status(409).json({ success: false, message: "Available medicine stock is insufficient." });
      }
      if (error.message === "INVALID_MEDICINE_QUANTITY") {
        return res.status(400).json({ success: false, message: "Medicine quantity is invalid." });
      }
    }
    if ((error as { code?: string }).code === "P2034") {
      return res.status(409).json({ success: false, message: "Stock changed during dispensing. Refresh and retry." });
    }
    return next(error);
  }
});

export default router;