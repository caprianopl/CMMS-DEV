import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, requireAdmin } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

// ─── Helper: sprawdź, czy użytkownik ma dostęp do modułu haseł ───────────────
async function canAccess(req: Request): Promise<boolean> {
  if (req.user?.role === 'ADMIN') return true;
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { permissions: true },
    });
    if (!user) return false;
    const perms = JSON.parse(user.permissions || '{}');
    return !!perms.canViewCredentials;
  } catch {
    return false;
  }
}

const INVALID_ID_LIST = Symbol('INVALID_ID_LIST');

function parseIdList(value: unknown): number[] | typeof INVALID_ID_LIST {
  if (value === null || value === '' || value === undefined) return [];
  const raw = Array.isArray(value) ? value : [value];
  const ids: number[] = [];
  for (const v of raw) {
    if (v === null || v === '') continue;
    const parsed = parseInt(String(v), 10);
    if (isNaN(parsed)) return INVALID_ID_LIST;
    ids.push(parsed);
  }
  return [...new Set(ids)];
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function getMultiOrLegacy(
  body: Record<string, unknown>,
  multiKey: string,
  legacyKey: string,
): unknown {
  return hasOwn(body, multiKey) ? body[multiKey] : body[legacyKey];
}

// ─── GET /api/credentials ─────────────────────────────────────────────────────
router.get('/', async (req: Request, res: Response): Promise<void> => {
  if (!(await canAccess(req))) {
    res.status(403).json({ error: 'Brak uprawnień do modułu haseł' });
    return;
  }
  try {
    const [credentials, halls] = await Promise.all([
      prisma.credential.findMany({
        orderBy: { createdAt: 'asc' },
        include: {
          hall: { select: { id: true, name: true } },
          line: { select: { id: true, name: true } },
          accesses: { orderBy: { accessLevel: 'asc' } },
        },
      }),
      prisma.hall.findMany({
        select: {
          id: true,
          name: true,
          lines: { select: { id: true, name: true } },
        },
      }),
    ]);
    const hallMap = new Map(halls.map(h => [h.id, { id: h.id, name: h.name }]));
    const lineMap = new Map(halls.flatMap(h => h.lines.map(l => [l.id, { id: l.id, name: l.name }])));
    const normalized = credentials.map(c => {
      const hallIds = c.hallIds.length > 0 ? c.hallIds : (c.hallId ? [c.hallId] : []);
      const lineIds = c.lineIds.length > 0 ? c.lineIds : (c.lineId ? [c.lineId] : []);
      return {
        ...c,
        hallIds,
        lineIds,
        halls: hallIds
          .map(id => hallMap.get(id))
          .filter((h): h is { id: number; name: string } => Boolean(h)),
        lines: lineIds
          .map(id => lineMap.get(id))
          .filter((l): l is { id: number; name: string } => Boolean(l)),
      };
    });
    res.json(normalized);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── POST /api/credentials ────────────────────────────────────────────────────
router.post('/', async (req: Request, res: Response): Promise<void> => {
  if (!(await canAccess(req))) {
    res.status(403).json({ error: 'Brak uprawnień do modułu haseł' });
    return;
  }
  const { name, objectType, notes, accesses } = req.body;
  if (!name || !objectType) {
    res.status(400).json({ error: 'Nazwa i typ obiektu są wymagane' });
    return;
  }
  if (!Array.isArray(accesses) || accesses.length === 0) {
    res.status(400).json({ error: 'Wymagany co najmniej jeden poziom dostępu' });
    return;
  }
  for (const a of accesses) {
    if (!a.accessLevel || !a.login || !a.password) {
      res.status(400).json({ error: 'Każdy poziom dostępu wymaga: poziom, login, hasło' });
      return;
    }
  }
  const parsedHallIds = parseIdList(getMultiOrLegacy(req.body as Record<string, unknown>, 'hallIds', 'hallId'));
  if (parsedHallIds === INVALID_ID_LIST) {
    res.status(400).json({ error: 'Nieprawidłowe hallIds' });
    return;
  }
  const parsedLineIds = parseIdList(getMultiOrLegacy(req.body as Record<string, unknown>, 'lineIds', 'lineId'));
  if (parsedLineIds === INVALID_ID_LIST) {
    res.status(400).json({ error: 'Nieprawidłowe lineIds' });
    return;
  }
  try {
    const credential = await prisma.credential.create({
      data: {
        name,
        objectType,
        notes: notes ? String(notes) : null,
        hallIds: parsedHallIds,
        lineIds: parsedLineIds,
        hallId: parsedHallIds[0] ?? null,
        lineId: parsedLineIds[0] ?? null,
        accesses: {
          create: accesses.map((a: { accessLevel: string; login: string; password: string }) => ({
            accessLevel: a.accessLevel,
            login: a.login,
            password: a.password,
          })),
        },
      },
      include: {
        hall: { select: { id: true, name: true } },
        line: { select: { id: true, name: true } },
        accesses: true,
      },
    });
    res.status(201).json(credential);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── PATCH /api/credentials/:id ──────────────────────────────────────────────
router.patch('/:id', async (req: Request, res: Response): Promise<void> => {
  if (!(await canAccess(req))) {
    res.status(403).json({ error: 'Brak uprawnień do modułu haseł' });
    return;
  }
  const id = parseInt(req.params.id, 10);
  const { name, objectType, notes } = req.body;
  const body = req.body as Record<string, unknown>;
  const hasHallIds = hasOwn(body, 'hallIds');
  const hasLineIds = hasOwn(body, 'lineIds');
  const hasHallId = hasOwn(body, 'hallId');
  const hasLineId = hasOwn(body, 'lineId');
  const parsedHallIds = (hasHallIds || hasHallId)
    ? parseIdList(getMultiOrLegacy(body, 'hallIds', 'hallId'))
    : undefined;
  const parsedLineIds = (hasLineIds || hasLineId)
    ? parseIdList(getMultiOrLegacy(body, 'lineIds', 'lineId'))
    : undefined;
  if (parsedHallIds === INVALID_ID_LIST) {
    res.status(400).json({ error: 'Nieprawidłowe hallIds' });
    return;
  }
  if (parsedLineIds === INVALID_ID_LIST) {
    res.status(400).json({ error: 'Nieprawidłowe lineIds' });
    return;
  }
  try {
    const credential = await prisma.credential.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(objectType !== undefined && { objectType }),
        ...(notes !== undefined && { notes: notes ? String(notes) : null }),
        ...(parsedHallIds !== undefined && { hallIds: parsedHallIds, hallId: parsedHallIds[0] ?? null }),
        ...(parsedLineIds !== undefined && { lineIds: parsedLineIds, lineId: parsedLineIds[0] ?? null }),
      },
      include: {
        hall: { select: { id: true, name: true } },
        line: { select: { id: true, name: true } },
        accesses: true,
      },
    });
    res.json(credential);
  } catch {
    res.status(404).json({ error: 'Wpis nie znaleziony' });
  }
});

// ─── DELETE /api/credentials/:id (ADMIN only) ────────────────────────────────
router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    await prisma.credential.delete({ where: { id } });
    res.json({ message: 'Wpis usunięty' });
  } catch {
    res.status(404).json({ error: 'Wpis nie znaleziony' });
  }
});

// ─── POST /api/credentials/:id/accesses ──────────────────────────────────────
router.post('/:id/accesses', async (req: Request, res: Response): Promise<void> => {
  if (!(await canAccess(req))) {
    res.status(403).json({ error: 'Brak uprawnień do modułu haseł' });
    return;
  }
  const credentialId = parseInt(req.params.id, 10);
  const { accessLevel, login, password } = req.body;
  if (!accessLevel || !login || !password) {
    res.status(400).json({ error: 'Poziom dostępu, login i hasło są wymagane' });
    return;
  }
  try {
    const access = await prisma.credentialAccess.create({
      data: { credentialId, accessLevel, login, password },
    });
    res.status(201).json(access);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── PATCH /api/credentials/:id/accesses/:aid ────────────────────────────────
router.patch('/:id/accesses/:aid', async (req: Request, res: Response): Promise<void> => {
  if (!(await canAccess(req))) {
    res.status(403).json({ error: 'Brak uprawnień do modułu haseł' });
    return;
  }
  const aid = parseInt(req.params.aid, 10);
  const { accessLevel, login, password } = req.body;
  try {
    const access = await prisma.credentialAccess.update({
      where: { id: aid },
      data: {
        ...(accessLevel !== undefined && { accessLevel }),
        ...(login !== undefined && { login }),
        ...(password !== undefined && { password }),
      },
    });
    res.json(access);
  } catch {
    res.status(404).json({ error: 'Poziom dostępu nie znaleziony' });
  }
});

// ─── DELETE /api/credentials/:id/accesses/:aid (ADMIN only) ──────────────────
router.delete('/:id/accesses/:aid', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const aid = parseInt(req.params.aid, 10);
  try {
    await prisma.credentialAccess.delete({ where: { id: aid } });
    res.json({ message: 'Poziom dostępu usunięty' });
  } catch {
    res.status(404).json({ error: 'Poziom dostępu nie znaleziony' });
  }
});

export default router;
