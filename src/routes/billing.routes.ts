import { Prisma } from "../generated/prisma/client.js";
import { Router } from "express";
import { prisma } from "../config/prisma.js";

const router = Router();

function isJsonObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

router.post("/payments", async (req, res, next) => {
  const { invoiceRecordId, paymentAmount, paymentMethod, referenceNumber, notes } = req.body ?? {};

  if (
    typeof invoiceRecordId !== "string" ||
    !invoiceRecordId.trim() ||
    typeof paymentAmount !== "number" ||
    !Number.isFinite(paymentAmount) ||
    paymentAmount <= 0 ||
    typeof paymentMethod !== "string" ||
    !paymentMethod.trim()
  ) {
    return res.status(400).json({
      success: false,
      message: "Invoice, positive payment amount, and payment method are required.",
    });
  }

  if (
    (referenceNumber !== undefined && typeof referenceNumber !== "string") ||
    (notes !== undefined && typeof notes !== "string")
  ) {
    return res.status(400).json({
      success: false,
      message: "Reference number and notes must be text.",
    });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const invoice = await tx.moduleRecord.findFirst({
        where: { id: invoiceRecordId, module: "billing" },
      });
      if (!invoice) {
        throw new Error("INVOICE_NOT_FOUND");
      }

      if (!isJsonObject(invoice.data) || invoice.data.recordType !== "invoice") {
        throw new Error("INVALID_INVOICE_RECORD");
      }

      const totalAmount = Number(invoice.data.totalAmount ?? 0);
      const paidAmount = Number(invoice.data.paidAmount ?? 0);
      const balanceAmount = Math.max(0, totalAmount - paidAmount);
      if (!Number.isFinite(totalAmount) || paymentAmount > balanceAmount) {
        throw new Error("PAYMENT_EXCEEDS_BALANCE");
      }

      const updatedPaidAmount = paidAmount + paymentAmount;
      const updatedBalanceAmount = Math.max(0, totalAmount - updatedPaidAmount);
      const updatedStatus = updatedBalanceAmount === 0 ? "PAID" : "PARTIALLY_PAID";
      const paymentNumber = `PAY-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const patientId = typeof invoice.data.patientId === "string" ? invoice.data.patientId : "";
      const patientName = typeof invoice.data.patientName === "string" ? invoice.data.patientName : "";
      const invoiceNumber = typeof invoice.data.invoiceNumber === "string" ? invoice.data.invoiceNumber : invoice.title;

      const [updatedInvoice, payment] = await Promise.all([
        tx.moduleRecord.update({
          where: { id: invoice.id },
          data: {
            status: updatedStatus,
            data: {
              ...invoice.data,
              paidAmount: updatedPaidAmount,
              balanceAmount: updatedBalanceAmount,
              lastPaymentAt: new Date().toISOString(),
            },
          },
        }),
        tx.moduleRecord.create({
          data: {
            module: "billing",
            title: paymentNumber,
            status: "RECORDED",
            data: {
              recordType: "payment",
              paymentNumber,
              invoiceRecordId: invoice.id,
              invoiceNumber,
              patientId,
              patientName,
              amount: paymentAmount,
              paymentMethod: paymentMethod.trim(),
              referenceNumber: typeof referenceNumber === "string" ? referenceNumber.trim() : "",
              notes: typeof notes === "string" ? notes.trim() : "",
              recordedAt: new Date().toISOString(),
            },
          },
        }),
      ]);

      return { invoice: updatedInvoice, payment };
    }, { isolationLevel: "Serializable" });

    return res.status(201).json({
      success: true,
      message: "Payment recorded and invoice balance updated.",
      data: result,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INVOICE_NOT_FOUND") {
        return res.status(404).json({ success: false, message: "Invoice not found." });
      }
      if (error.message === "INVALID_INVOICE_RECORD") {
        return res.status(400).json({ success: false, message: "Selected record is not an invoice." });
      }
      if (error.message === "PAYMENT_EXCEEDS_BALANCE") {
        return res.status(409).json({ success: false, message: "Payment exceeds the outstanding invoice balance." });
      }
    }
    if ((error as { code?: string }).code === "P2034") {
      return res.status(409).json({ success: false, message: "Invoice balance changed. Refresh and retry the payment." });
    }
    return next(error);
  }
});

export default router;