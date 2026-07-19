import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, requireAdmin } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate, requireAdmin);

// GET /api/applogs
// Query: ?limit=200&level=ERROR&date=2026-03-28
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const limit = Math.min(parseInt(String(req.query.limit || '200'), 10), 500);
  const level = String(req.query.level || '').trim();
  const date  = String(req.query.date  || '').trim();

  try {
    const where: any = {};
    if (level) where.level = level;
    if (date) {
      const from = new Date(date);
      const to   = new Date(date);
      to.setDate(to.getDate() + 1);
      where.createdAt = { gte: from, lt: to };
    }

    const logs = await prisma.appLog.findMany({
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

// DELETE /api/applogs – wyczyść wszystkie
router.delete('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    const result = await prisma.appLog.deleteMany({});
    res.json({ success: true, deleted: result.count });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
