import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, requireAdmin } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

// GET /api/logs (ADMIN only)
// Query params: ?limit=100&user=email@...&action=LOGIN&entity=MACHINE&date=2025-03-27
router.get('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const limit  = Math.min(parseInt(String(req.query.limit || '200'), 10), 500);
  const user   = String(req.query.user   || '').trim();
  const action = String(req.query.action || '').trim();
  const entity = String(req.query.entity || '').trim();
  const date   = String(req.query.date   || '').trim(); // format: YYYY-MM-DD

  try {
    const where: any = {};
    if (user)   where.userEmail = { contains: user, mode: 'insensitive' };
    if (action) where.action    = action;
    if (entity) where.entity    = entity;
    if (date) {
      const from = new Date(date);
      const to   = new Date(date);
      to.setDate(to.getDate() + 1);
      where.createdAt = { gte: from, lt: to };
    }

    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    res.json(logs);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// DELETE /api/logs (ADMIN only)
// Usuwa wszystkie logi z bazy danych
router.delete('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await prisma.auditLog.deleteMany({});
    res.json({ success: true, deleted: result.count });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
