CREATE TABLE "module_records" (
    "id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "module_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "module_records_module_status_createdAt_idx"
    ON "module_records"("module", "status", "createdAt");

CREATE INDEX "module_records_module_title_idx"
    ON "module_records"("module", "title");