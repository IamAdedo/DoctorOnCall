-- CreateTable
CREATE TABLE "TriageTemplateVersion" (
    "id" UUID NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'published',
    "definition" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TriageTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TriageSession" (
    "id" TEXT NOT NULL,
    "patientId" TEXT,
    "templateId" TEXT NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "triageTemplateVersionId" UUID,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "currentNodeId" TEXT NOT NULL,
    "urgencyFloor" TEXT,
    "escalations" JSONB NOT NULL DEFAULT '[]',
    "outcomeId" TEXT,
    "outcomeUrgency" TEXT,
    "baseUrgency" TEXT,
    "adviceKey" TEXT,
    "referralRequired" BOOLEAN,
    "escalated" BOOLEAN,
    "createdByUserId" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TriageSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TriageAnswer" (
    "id" UUID NOT NULL,
    "sessionId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "sequence" INTEGER NOT NULL,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TriageAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TriageTemplateVersion_templateId_status_idx" ON "TriageTemplateVersion"("templateId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TriageTemplateVersion_templateId_version_key" ON "TriageTemplateVersion"("templateId", "version");

-- CreateIndex
CREATE INDEX "TriageSession_patientId_idx" ON "TriageSession"("patientId");

-- CreateIndex
CREATE INDEX "TriageSession_status_idx" ON "TriageSession"("status");

-- CreateIndex
CREATE INDEX "TriageSession_templateId_templateVersion_idx" ON "TriageSession"("templateId", "templateVersion");

-- CreateIndex
CREATE INDEX "TriageAnswer_sessionId_idx" ON "TriageAnswer"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "TriageAnswer_sessionId_sequence_key" ON "TriageAnswer"("sessionId", "sequence");

-- AddForeignKey
ALTER TABLE "TriageSession" ADD CONSTRAINT "TriageSession_triageTemplateVersionId_fkey" FOREIGN KEY ("triageTemplateVersionId") REFERENCES "TriageTemplateVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TriageAnswer" ADD CONSTRAINT "TriageAnswer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TriageSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
