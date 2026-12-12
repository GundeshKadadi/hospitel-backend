import { Prisma } from "../generated/prisma/client.js";
import { Router } from "express";
import { prisma } from "../config/prisma.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createModuleRecordsRouter(module: string) {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
      const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
      const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
      const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize ?? "25"), 10) || 25));
      const where: Prisma.ModuleRecordWhereInput = {
        module,
        ...(status ? { status } : {}),
        ...(search ? { title: { contains: search, mode: "insensitive" } } : {}),
      };

      const [records, total] = await Promise.all([
        prisma.moduleRecord.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.moduleRecord.count({ where }),
      ]);

      return res.json({ success: true, count: records.length, total, page, pageSize, data: records });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const body = req.body ?? {};
      if (!isObject(body.data)) {
        return res.status(400).json({ success: false, message: "data must be a JSON object." });
      }

      const title = typeof body.title === "string"
        ? body.title.trim()
        : typeof body.data.title === "string"
          ? body.data.title.trim()
          : typeof body.data.name === "string"
            ? body.data.name.trim()
            : module;
      const status = typeof body.status === "string" && body.status.trim()
        ? body.status.trim().toUpperCase()
        : "OPEN";

      const record = await prisma.moduleRecord.create({
        data: { module, title, status, data: body.data as Prisma.InputJsonObject },
      });

      return res.status(201).json({ success: true, data: record });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const record = await prisma.moduleRecord.findFirst({
        where: { id: req.params.id, module },
      });

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found." });
      }

      return res.json({ success: true, data: record });
    } catch (error) {
      return next(error);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const body = req.body ?? {};
      const existing = await prisma.moduleRecord.findFirst({
        where: { id: req.params.id, module },
        select: { id: true, data: true },
      });

      if (!existing) {
        return res.status(404).json({ success: false, message: "Record not found." });
      }

      const update: Prisma.ModuleRecordUpdateInput = {};
      if (body.title !== undefined) {
        if (typeof body.title !== "string" || !body.title.trim()) {
          return res.status(400).json({ success: false, message: "title must be a non-empty string." });
        }
        update.title = body.title.trim();
      }
      if (body.status !== undefined) {
        if (typeof body.status !== "string" || !body.status.trim()) {
          return res.status(400).json({ success: false, message: "status must be a non-empty string." });
        }
        update.status = body.status.trim().toUpperCase();
      }
      if (body.data !== undefined) {
        if (!isObject(body.data)) {
          return res.status(400).json({ success: false, message: "data must be a JSON object." });
        }
        update.data = {
          ...(isObject(existing.data) ? existing.data : {}),
          ...body.data,
        } as Prisma.InputJsonObject;
      }

      const record = await prisma.moduleRecord.update({
        where: { id: existing.id },
        data: update,
      });

      return res.json({ success: true, data: record });
    } catch (error) {
      return next(error);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const existing = await prisma.moduleRecord.findFirst({
        where: { id: req.params.id, module },
        select: { id: true },
      });

      if (!existing) {
        return res.status(404).json({ success: false, message: "Record not found." });
      }

      await prisma.moduleRecord.delete({ where: { id: existing.id } });
      return res.json({ success: true, message: "Record deleted." });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}