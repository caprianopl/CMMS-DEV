import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export type AppLogLevel = 'ERROR' | 'WARN' | 'INFO' | 'HTTP';

export async function appLog(
  level: AppLogLevel,
  message: string,
  meta?: Record<string, unknown>,
): Promise<void> {
  try {
    await prisma.appLog.create({
      data: {
        level,
        message,
        meta: meta ? JSON.stringify(meta) : undefined,
      },
    });
  } catch (err) {
    console.error('AppLog write error:', err);
  }
}

export const appLogError = (msg: string, meta?: Record<string, unknown>) => appLog('ERROR', msg, meta);
export const appLogWarn  = (msg: string, meta?: Record<string, unknown>) => appLog('WARN',  msg, meta);
export const appLogInfo  = (msg: string, meta?: Record<string, unknown>) => appLog('INFO',  msg, meta);
export const appLogHttp  = (msg: string, meta?: Record<string, unknown>) => appLog('HTTP',  msg, meta);
