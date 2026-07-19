CREATE TABLE "Credential" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "objectType" TEXT NOT NULL,
    "hallId" INTEGER,
    "lineId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Credential_hallId_fkey"
        FOREIGN KEY ("hallId") REFERENCES "Hall"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Credential_lineId_fkey"
        FOREIGN KEY ("lineId") REFERENCES "Line"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "CredentialAccess" (
    "id" SERIAL PRIMARY KEY,
    "accessLevel" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "credentialId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CredentialAccess_credentialId_fkey"
        FOREIGN KEY ("credentialId") REFERENCES "Credential"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
