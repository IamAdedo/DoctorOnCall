/*
  Warnings:

  - The primary key for the `Consultation` table will be changed. If it partially fails, the table could be left without primary key constraint.

*/
-- DropForeignKey
ALTER TABLE "ConsultationMessage" DROP CONSTRAINT "ConsultationMessage_consultationId_fkey";

-- DropForeignKey
ALTER TABLE "ConsultationNote" DROP CONSTRAINT "ConsultationNote_consultationId_fkey";

-- AlterTable
ALTER TABLE "Consultation" DROP CONSTRAINT "Consultation_pkey",
ALTER COLUMN "id" SET DATA TYPE TEXT,
ADD CONSTRAINT "Consultation_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "ConsultationMessage" ALTER COLUMN "consultationId" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "ConsultationNote" ALTER COLUMN "consultationId" SET DATA TYPE TEXT;

-- AddForeignKey
ALTER TABLE "ConsultationMessage" ADD CONSTRAINT "ConsultationMessage_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsultationNote" ADD CONSTRAINT "ConsultationNote_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
