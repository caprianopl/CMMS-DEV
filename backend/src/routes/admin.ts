import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { authenticate, requireAdmin, UserPermissions } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

const DEFAULT_RESET_PASSWORD = 'ABcd1235';

router.use(authenticate, requireAdmin);

const _rawDomains = process.env.ALLOWED_EMAIL_DOMAINS || '';
const allowedDomains: string[] = _rawDomains.trim()
  ? _rawDomains.split(',').map((d) => d.trim().toLowerCase())
  : [];

function isAllowedDomain(email: string): boolean {
  if (allowedDomains.length === 0) return true;
  const atIndex = email.lastIndexOf('@');
  if (atIndex < 1) return false;
  const domain = email.slice(atIndex + 1).toLowerCase();
  return !!domain && allowedDomains.includes(domain);
}

const ALLOWED_PERMISSION_KEYS: (keyof UserPermissions)[] = [
  'canAddPhotos',
  'canAddDocuments',
  'canAddComponents',
  'canEditMachines',
  'canAddMachines',
  'canViewCredentials',
  'canManageEquipment',
];

// POST /api/admin/users
router.post('/users', async (req: Request, res: Response): Promise<void> => {
  const { email, password, name, role } = req.body;

  if (!email || !password) {
    res.status(400).json({ error: 'Email i hasło są wymagane' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Hasło musi mieć co najmniej 6 znaków' });
    return;
  }
  if (!isAllowedDomain(email)) {
    res.status(400).json({ error: 'Domena e-mail nie jest dozwolona' });
    return;
  }
  if (role && !['USER', 'ADMIN'].includes(role)) {
    res.status(400).json({ error: 'Rola musi być USER lub ADMIN' });
    return;
  }

  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      res.status(409).json({ error: 'Użytkownik z tym emailem już istnieje' });
      return;
    }
    const hashed = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { email, password: hashed, name: name || null, role: role || 'USER' },
      select: { id: true, email: true, name: true, role: true, permissions: true, createdAt: true },
    });
    res.status(201).json({ message: 'Użytkownik utworzony pomyślnie', user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// GET /api/admin/users
router.get('/users', async (_req: Request, res: Response): Promise<void> => {
  try {
    const users = await prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true, permissions: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(users);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/admin/users/:id/role
router.patch('/users/:id/role', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { role } = req.body;

  if (!['USER', 'ADMIN'].includes(role)) {
    res.status(400).json({ error: 'Rola musi być USER lub ADMIN' });
    return;
  }
  try {
    const user = await prisma.user.update({
      where: { id },
      data: { role },
      select: { id: true, email: true, name: true, role: true, permissions: true },
    });
    res.json({ message: 'Rola zaktualizowana', user });
  } catch {
    res.status(404).json({ error: 'Użytkownik nie znaleziony' });
  }
});

// PATCH /api/admin/users/:id/permissions
router.patch('/users/:id/permissions', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const incoming = req.body as Record<string, unknown>;

  const perms: UserPermissions = {};
  for (const key of ALLOWED_PERMISSION_KEYS) {
    if (key in incoming) {
      perms[key] = Boolean(incoming[key]);
    }
  }

  try {
    const user = await prisma.user.update({
      where: { id },
      data: { permissions: JSON.stringify(perms) },
      select: { id: true, email: true, name: true, role: true, permissions: true },
    });
    res.json({ message: 'Uprawnienia zaktualizowane', user });
  } catch {
    res.status(404).json({ error: 'Użytkownik nie znaleziony' });
  }
});

// PATCH /api/admin/users/:id/password – resetuje hasło do domyślnego
router.patch('/users/:id/password', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);

  if (req.user?.id === id) {
    res.status(400).json({ error: 'Nie możesz zresetować własnego hasła tą metodą.' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) {
      res.status(404).json({ error: 'Użytkownik nie znaleziony' });
      return;
    }

    const hashed = await bcrypt.hash(DEFAULT_RESET_PASSWORD, 10);

    await prisma.user.update({
      where: { id },
      data: { password: hashed, mustChangePassword: true },
    });

    res.json({ message: `Hasło zresetowane. Użytkownik musi się zalogować hasłem tymczasowym i ustawić nowe.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// DELETE /api/admin/users/:id
router.delete('/users/:id', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);

  if (req.user?.id === id) {
    res.status(400).json({ error: 'Nie możesz usunąć własnego konta' });
    return;
  }

  try {
    await prisma.user.delete({ where: { id } });
    res.json({ message: 'Użytkownik usunięty' });
  } catch {
    res.status(404).json({ error: 'Użytkownik nie znaleziony' });
  }
});

// GET /api/admin/stats
router.get('/stats', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [totalUsers, adminCount, userCount] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'ADMIN' } }),
      prisma.user.count({ where: { role: 'USER' } }),
    ]);
    res.json({ totalUsers, adminCount, userCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;