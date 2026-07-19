import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, requireAdmin } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

// ─── Hale ─────────────────────────────────────────────────────────────────────

// GET /api/halls – pełne drzewo hal → linii → maszyn
router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    const halls = await prisma.hall.findMany({
      orderBy: { name: 'asc' },
      include: {
        lines: {
          orderBy: { name: 'asc' },
          include: {
            machines: {
              orderBy: { name: 'asc' },
              select: {
                id: true,
                name: true,
                manufacturer: true,
                model: true,
                serialNumber: true,
              },
            },
          },
        },
      },
    });
    res.json(halls);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// GET /api/halls/:id
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const hall = await prisma.hall.findUnique({
      where: { id },
      include: {
        lines: {
          orderBy: { name: 'asc' },
          include: {
            machines: {
              orderBy: { name: 'asc' },
              select: { id: true, name: true, manufacturer: true, model: true, serialNumber: true },
            },
          },
        },
      },
    });
    if (!hall) { res.status(404).json({ error: 'Hala nie znaleziona' }); return; }
    res.json(hall);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// POST /api/halls (ADMIN)
router.post('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { name, description } = req.body;
  if (!name) { res.status(400).json({ error: 'Nazwa hali jest wymagana' }); return; }
  try {
    const hall = await prisma.hall.create({ data: { name, description: description || null } });
    res.status(201).json(hall);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/halls/:id (ADMIN)
router.patch('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, description } = req.body;
  try {
    const hall = await prisma.hall.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
      },
    });
    res.json(hall);
  } catch {
    res.status(404).json({ error: 'Hala nie znaleziona' });
  }
});

// DELETE /api/halls/:id (ADMIN)
router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    await prisma.hall.delete({ where: { id } });
    res.json({ message: 'Hala usunięta' });
  } catch {
    res.status(404).json({ error: 'Hala nie znaleziona' });
  }
});

// ─── Linie w hali ─────────────────────────────────────────────────────────────

// POST /api/halls/:hallId/lines (ADMIN)
router.post('/:hallId/lines', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const hallId = parseInt(req.params.hallId, 10);
  const { name, description } = req.body;
  if (!name) { res.status(400).json({ error: 'Nazwa linii jest wymagana' }); return; }
  try {
    const line = await prisma.line.create({ data: { name, description: description || null, hallId } });
    res.status(201).json(line);
  } catch (err: any) {
    if (err.code === 'P2003') { res.status(404).json({ error: 'Hala nie znaleziona' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/halls/:hallId/lines/:lineId (ADMIN)
router.patch('/:hallId/lines/:lineId', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const lineId = parseInt(req.params.lineId, 10);
  const { name, description } = req.body;
  try {
    const line = await prisma.line.update({
      where: { id: lineId },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
      },
    });
    res.json(line);
  } catch {
    res.status(404).json({ error: 'Linia nie znaleziona' });
  }
});

// DELETE /api/halls/:hallId/lines/:lineId (ADMIN)
router.delete('/:hallId/lines/:lineId', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const lineId = parseInt(req.params.lineId, 10);
  try {
    await prisma.line.delete({ where: { id: lineId } });
    res.json({ message: 'Linia usunięta' });
  } catch {
    res.status(404).json({ error: 'Linia nie znaleziona' });
  }
});

export default router;
