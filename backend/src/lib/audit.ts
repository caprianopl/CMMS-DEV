import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Ile dni przechowywać logi
const RETENTION_DAYS = 30;

export type AuditAction = 'LOGIN' | 'ADD' | 'EDIT' | 'DELETE' | 'VIEW' | 'LOGOUT' | 'SEARCH';
export type AuditEntity = 'MACHINE' | 'PHOTO' | 'DOCUMENT' | 'USER' | 'COMPONENT' | 'CREDENTIALS';

export async function logAction(params: {
  userId?: number;
  userEmail: string;
  action: AuditAction;
  entity: AuditEntity;
  entityName?: string;
  details?: string;
}): Promise<void> {
  try {
    // Zapisz nowy wpis
    await prisma.auditLog.create({
      data: {
        userId:     params.userId ?? null,
        userEmail:  params.userEmail,
        action:     params.action,
        entity:     params.entity,
        entityName: params.entityName ?? null,
        details:    params.details ?? null,
      },
    });

    // Przy okazji usuń stare wpisy (starsze niż RETENTION_DAYS)
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - RETENTION_DAYS);
    await prisma.auditLog.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
  } catch (err) {
    // Błąd logu nie może zatrzymać działania aplikacji
    console.error('AuditLog error:', err);
  }
}