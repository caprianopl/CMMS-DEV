
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { authenticate } from '../middleware/auth.js';
import { logAction } from '../lib/audit.js';

const router = Router();
const prisma = new PrismaClient();

// POST /api/login
router.post('/login', async (req: Request, res: Response): Promise<void> => {
  const { email: rawEmail, password } = req.body;
  const email = (rawEmail || '').toLowerCase().trim();

  if (!email || !password) {
    res.status(400).json({ error: 'Email i hasło są wymagane' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      res.status(401).json({ error: 'Nieprawidłowy email lub hasło' });
      return;
    }

    const valid = user.password ? await bcrypt.compare(password, user.password) : false;
    if (!valid) {
      res.status(401).json({ error: 'Nieprawidłowy email lub hasło' });
      return;
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      res.status(500).json({ error: 'Błąd konfiguracji serwera' });
      return;
    }

    const expiresIn = (process.env.JWT_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn'];
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      secret,
      { expiresIn }
    );

    // ─── Audit log ────────────────────────────────────────────────────────────
    await logAction({
      userId:    user.id,
      userEmail: user.email,
      action:    'LOGIN',
      entity:    'USER',
      entityName: user.name || user.email,
    });

    res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      mustChangePassword: user.mustChangePassword,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// GET /api/me
router.get('/me', async (req: Request, res: Response): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Brak tokena' });
    return;
  }

  const token = authHeader.split(' ')[1];
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'Błąd konfiguracji' });
    return;
  }

  try {
    const payload = jwt.verify(token, secret) as { id: number };
    const user = await prisma.user.findUnique({
      where: { id: payload.id },
      select: { id: true, email: true, name: true, role: true, permissions: true, createdAt: true },
    });
    if (!user) {
      res.status(404).json({ error: 'Użytkownik nie znaleziony' });
      return;
    }
    res.json(user);
  } catch {
    res.status(401).json({ error: 'Nieprawidłowy token' });
  }
});

// PATCH /api/users/me/password
router.patch('/users/me/password', authenticate, async (req: Request, res: Response): Promise<void> => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: 'Aktualne i nowe hasło są wymagane' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'Nowe hasło musi mieć co najmniej 6 znaków' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) {
      res.status(404).json({ error: 'Użytkownik nie znaleziony' });
      return;
    }
    if (!user.password) {
      res.status(400).json({ error: 'Brak hasła. Skontaktuj się z administratorem.' });
      return;
    }

    const valid = await bcrypt.compare(currentPassword, user.password);
    if (!valid) {
      res.status(401).json({ error: 'Aktualne hasło jest nieprawidłowe' });
      return;
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashed, mustChangePassword: false },
    });

    res.json({ message: 'Hasło zostało zmienione' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// POST /api/forgot-password
router.post('/forgot-password', async (_req: Request, res: Response): Promise<void> => {
  res.json({ message: 'Skontaktuj się z administratorem w celu zresetowania hasła.' });
});

// POST /api/reset-password – wyłączony
router.post('/reset-password', async (_req: Request, res: Response): Promise<void> => {
  res.status(410).json({ error: 'Resetowanie hasła przez link jest wyłączone. Skontaktuj się z administratorem.' });
});

// POST /api/logout
router.post('/logout', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    await logAction({
      userId:    req.user?.id,
      userEmail: req.user?.email ?? 'unknown',
      action:    'LOGOUT',
      entity:    'USER',
      entityName: req.user?.email ?? 'unknown',
    });
  } catch (err) {
    console.error('Logout log error:', err);
  }
  res.json({ ok: true });
});
export default router;
