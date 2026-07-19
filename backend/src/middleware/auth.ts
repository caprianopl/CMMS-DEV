import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export interface UserPermissions {
  canAddPhotos?: boolean;
  canAddDocuments?: boolean;
  canAddComponents?: boolean;
  canEditMachines?: boolean;
  canAddMachines?: boolean;
  canViewCredentials?: boolean;
  canManageEquipment?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: { id: number; email: string; role: string };
    }
  }
}

export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Brak tokena autoryzacji' });
    return;
  }

  const token = authHeader.split(' ')[1];
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'Błąd konfiguracji serwera' });
    return;
  }

  try {
    const payload = jwt.verify(token, secret) as { id: number; email: string; role: string };
    req.user = { id: payload.id, email: payload.email, role: payload.role };
    next();
  } catch {
    res.status(401).json({ error: 'Nieprawidłowy lub wygasły token' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Brak uprawnień administratora' });
    return;
  }
  next();
}

export function requirePermission(permission: keyof UserPermissions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'Brak autoryzacji' });
      return;
    }

    // Admin zawsze ma dostęp
    if (req.user.role === 'ADMIN') {
      next();
      return;
    }

    // Dla zwykłego użytkownika sprawdź uprawnienia z bazy
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { permissions: true },
      });

      if (!user) {
        res.status(401).json({ error: 'Użytkownik nie znaleziony' });
        return;
      }

      let perms: UserPermissions = {};
      try {
        perms = JSON.parse(user.permissions || '{}');
      } catch {
        perms = {};
      }

      if (!perms[permission]) {
        res.status(403).json({ error: 'Brak uprawnień' });
        return;
      }

      next();
    } catch (err) {
      console.error('requirePermission error:', err);
      res.status(500).json({ error: 'Błąd serwera' });
    }
  };
}