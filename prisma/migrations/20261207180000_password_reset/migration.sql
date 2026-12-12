ALTER TABLE "user_accounts"
ADD COLUMN "passwordResetTokenHash" TEXT,
ADD COLUMN "passwordResetExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "user_accounts_passwordResetTokenHash_key"
ON "user_accounts"("passwordResetTokenHash");