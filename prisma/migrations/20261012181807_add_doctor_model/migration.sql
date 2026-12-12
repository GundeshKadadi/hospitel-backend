-- CreateTable
CREATE TABLE "doctors" (
    "id" TEXT NOT NULL,
    "doctorNumber" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "specialization" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "qualification" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "consultationFee" DECIMAL(10,2),
    "availability" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "yearsOfExperience" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doctors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "doctors_doctorNumber_key" ON "doctors"("doctorNumber");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_email_key" ON "doctors"("email");

-- CreateIndex
CREATE INDEX "doctors_firstName_lastName_idx" ON "doctors"("firstName", "lastName");

-- CreateIndex
CREATE INDEX "doctors_department_idx" ON "doctors"("department");

-- CreateIndex
CREATE INDEX "doctors_specialization_idx" ON "doctors"("specialization");

-- CreateIndex
CREATE INDEX "doctors_isActive_idx" ON "doctors"("isActive");
