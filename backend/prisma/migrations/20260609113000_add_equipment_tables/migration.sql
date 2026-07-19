CREATE TABLE IF NOT EXISTS "EquipmentCategory" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "icon" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EquipmentCategory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentCategory_name_key" ON "EquipmentCategory"("name");

CREATE TABLE IF NOT EXISTS "EquipmentTemplate" (
  "id" SERIAL NOT NULL,
  "categoryId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EquipmentTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EquipmentTemplate_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "EquipmentCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "EquipmentTemplate_categoryId_idx" ON "EquipmentTemplate"("categoryId");

CREATE TABLE IF NOT EXISTS "EquipmentTemplateParameter" (
  "id" SERIAL NOT NULL,
  "templateId" INTEGER NOT NULL,
  "paramKey" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "unit" TEXT,
  "type" TEXT NOT NULL DEFAULT 'text',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "EquipmentTemplateParameter_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EquipmentTemplateParameter_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "EquipmentTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentTemplateParameter_templateId_paramKey_key" ON "EquipmentTemplateParameter"("templateId", "paramKey");
CREATE INDEX IF NOT EXISTS "EquipmentTemplateParameter_templateId_idx" ON "EquipmentTemplateParameter"("templateId");

CREATE TABLE IF NOT EXISTS "Equipment" (
  "id" SERIAL NOT NULL,
  "categoryId" INTEGER NOT NULL,
  "templateId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "location" TEXT,
  "parameters" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Equipment_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "EquipmentCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Equipment_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "EquipmentTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "Equipment_categoryId_idx" ON "Equipment"("categoryId");
CREATE INDEX IF NOT EXISTS "Equipment_templateId_idx" ON "Equipment"("templateId");
