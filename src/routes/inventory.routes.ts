import { Prisma } from "../generated/prisma/client.js";
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

function isJsonObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

router.post("/purchases/:id/receive", async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const purchase = await tx.moduleRecord.findFirst({
        where: { id: req.params.id, module: "inventory" },
      });
      if (!purchase || !isJsonObject(purchase.data) || purchase.data.recordType !== "purchase") {
        throw new Error("PURCHASE_NOT_FOUND");
      }
      if (purchase.status === "RECEIVED") {
        throw new Error("PURCHASE_ALREADY_RECEIVED");
      }

      const orderItems = purchase.data.items;
      if (!Array.isArray(orderItems) || orderItems.length === 0) {
        throw new Error("PURCHASE_HAS_NO_ITEMS");
      }

      const inventoryRecords = await tx.moduleRecord.findMany({
        where: { module: "inventory" },
      });
      const receivedItems = [];

      for (const orderItem of orderItems) {
        if (!isJsonObject(orderItem)) throw new Error("INVALID_PURCHASE_ITEM");
        const itemName = typeof orderItem.name === "string" ? orderItem.name.trim() : "";
        const quantity = Number(orderItem.quantity);
        const unit = typeof orderItem.unit === "string" ? orderItem.unit : "Units";
        if (!itemName || !Number.isFinite(quantity) || quantity <= 0) {
          throw new Error("INVALID_PURCHASE_ITEM");
        }

        const existing = inventoryRecords.find((record) =>
          isJsonObject(record.data) &&
          record.data.recordType !== "purchase" &&
          record.data.recordType !== "transaction" &&
          typeof record.data.name === "string" &&
          record.data.name.toLowerCase() === itemName.toLowerCase(),
        );
        const existingData = existing && isJsonObject(existing.data) ? existing.data : null;
        const currentStock = existingData ? Number(existingData.currentStock ?? 0) : 0;
        const reorderLevel = existingData ? Number(existingData.reorderLevel ?? 0) : 0;
        const updatedStock = currentStock + quantity;
        const itemStatus = updatedStock <= 0
          ? "OUT_OF_STOCK"
          : updatedStock <= reorderLevel
            ? "LOW_STOCK"
            : "IN_STOCK";
        let itemRecordId: string;
        if (existing) {
          const updatedItem = await tx.moduleRecord.update({
              where: { id: existing.id },
              data: {
                status: itemStatus,
                data: { ...existingData, currentStock: updatedStock },
              },
            });
          itemRecordId = updatedItem.id;
        } else {
          const createdItem = await tx.moduleRecord.create({
              data: {
                module: "inventory",
                title: itemName,
                status: itemStatus,
                data: {
                  recordType: "item",
                  itemCode: `ITEM-${Date.now()}-${receivedItems.length + 1}`,
                  name: itemName,
                  category: "Other",
                  unit,
                  currentStock: updatedStock,
                  reorderLevel: 0,
                  supplier: typeof purchase.data.supplier === "string" ? purchase.data.supplier : "Not assigned",
                  location: "Main Store",
                },
              },
            });
          itemRecordId = createdItem.id;
        }

        const purchaseNumber = typeof purchase.data.purchaseNumber === "string"
          ? purchase.data.purchaseNumber
          : purchase.title;
        await tx.moduleRecord.create({
          data: {
            module: "inventory",
            title: `TXN-${Date.now()}-${receivedItems.length + 1}`,
            status: "RECORDED",
            data: {
              recordType: "transaction",
              type: "STOCK_IN",
              inventoryRecordId: itemRecordId,
              purchaseRecordId: purchase.id,
              item: itemName,
              quantity,
              unit,
              reference: purchaseNumber,
              recordedAt: new Date().toISOString(),
              user: "Inventory",
            },
          },
        });
        receivedItems.push({ itemRecordId, name: itemName, quantity });
      }

      const updatedPurchase = await tx.moduleRecord.update({
        where: { id: purchase.id },
        data: {
          status: "RECEIVED",
          data: {
            ...purchase.data,
            receivedAt: new Date().toISOString(),
            receivedItems,
          },
        },
      });
      return { purchase: updatedPurchase, receivedItems };
    }, { isolationLevel: "Serializable" });

    return res.status(200).json({ success: true, message: "Purchase received and inventory updated.", data: result });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "PURCHASE_NOT_FOUND") {
        return res.status(404).json({ success: false, message: "Purchase order not found." });
      }
      if (error.message === "PURCHASE_ALREADY_RECEIVED") {
        return res.status(409).json({ success: false, message: "Purchase order has already been received." });
      }
      if (error.message === "PURCHASE_HAS_NO_ITEMS" || error.message === "INVALID_PURCHASE_ITEM") {
        return res.status(400).json({ success: false, message: "Purchase order contains invalid items." });
      }
    }
    if ((error as { code?: string }).code === "P2034") {
      return res.status(409).json({ success: false, message: "Inventory changed during receipt. Refresh and retry." });
    }
    return next(error);
  }
});

export default router;