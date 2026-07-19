import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { authenticate, requireAdmin, requirePermission } from '../middleware/auth.js';
import { logAction } from '../lib/audit.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

// ─── Helper: wyciągnij public_id z URL Cloudinary ─────────────────────────────
function extractPublicId(url: string): string | null {
  try {
    if (!url.includes('res.cloudinary.com')) return null;
    const match = url.match(/\/upload\/(?:v\d+\/)?(.+)$/);
    if (!match) return null;
    return match[1].replace(/\.[^/.]+$/, '');
  } catch { return null; }
}

async function deleteFromCloudinary(url: string, resourceType: 'image' | 'raw' = 'raw'): Promise<void> {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) return;
  const publicId = extractPublicId(url);
  if (!publicId) return;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key:    process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  try { await cloudinary.uploader.destroy(publicId, { resource_type: resourceType }); }
  catch (err) { console.error(`Cloudinary destroy error (${publicId}):`, err); }
}

// ─── FEATURE #5: Usuwanie pustych folderów Cloudinary ────────────────────────
async function cleanEmptyCloudinaryFolders(url: string): Promise<void> {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) return;
  const publicId = extractPublicId(url);
  if (!publicId || !publicId.includes('/')) return;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key:    process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  const folderPath = publicId.substring(0, publicId.lastIndexOf('/'));
  await deleteEmptyFolderChain(folderPath);
}

async function deleteEmptyFolderChain(folderPath: string): Promise<void> {
  if (!folderPath || !folderPath.includes('/')) return;
  try {
    const [resources, subfolders] = await Promise.all([
      cloudinary.api.resources({ type: 'upload', prefix: folderPath + '/', max_results: 1 }),
      cloudinary.api.sub_folders(folderPath).catch(() => ({ folders: [] })),
    ]);
    if (resources.resources.length > 0 || (subfolders as any).folders.length > 0) return;
    await cloudinary.api.delete_folder(folderPath);
    console.log(`Usunięto pusty folder Cloudinary: ${folderPath}`);
    const parentPath = folderPath.substring(0, folderPath.lastIndexOf('/'));
    await deleteEmptyFolderChain(parentPath);
  } catch (err: any) {
    if (err?.http_code !== 404) {
      console.error(`Błąd czyszczenia folderu Cloudinary (${folderPath}):`, err?.message || err);
    }
  }
}

// ─── GET /api/component-types?q=&limit= ──────────────────────────────────────
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const q     = String(req.query.q     || '').trim();
  const limit = Math.min(parseInt(String(req.query.limit || '20'), 10), 1000);
  try {
    const types = await prisma.componentType.findMany({
      where: q ? {
        OR: [
          { name:         { contains: q, mode: 'insensitive' } },
          { manufacturer: { contains: q, mode: 'insensitive' } },
          { model:        { contains: q, mode: 'insensitive' } },
        ],
      } : undefined,
      orderBy: { name: 'asc' },
      take: limit,
      include: {
        documents: { orderBy: { createdAt: 'asc' } },
        _count: { select: { components: true } },
      },
    });
    res.json(types);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── GET /api/component-types/:id ────────────────────────────────────────────
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const type = await prisma.componentType.findUnique({
      where: { id },
      include: {
        documents: { orderBy: { createdAt: 'asc' } },
        _count: { select: { components: true } },
      },
    });
    if (!type) { res.status(404).json({ error: 'Typ podzespołu nie znaleziony' }); return; }
    res.json(type);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── POST /api/component-types ───────────────────────────────────────────────
router.post('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { name, category, manufacturer, model, description } = req.body;
  if (!name) { res.status(400).json({ error: 'Nazwa jest wymagana' }); return; }
  try {
    const type = await prisma.componentType.create({
      data: {
        name,
        category:     category || 'OTHER',
        manufacturer: manufacturer || null,
        model:        model || null,
        description:  description || null,
      },
      include: { documents: true },
    });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'COMPONENT',
      entityName: `[TYP] ${name}`,
    });
    res.status(201).json(type);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── PATCH /api/component-types/:id ──────────────────────────────────────────
router.patch('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, category, manufacturer, model, description } = req.body;
  try {
    const type = await prisma.componentType.update({
      where: { id },
      data: {
        ...(name         !== undefined && { name }),
        ...(category     !== undefined && { category }),
        ...(manufacturer !== undefined && { manufacturer }),
        ...(model        !== undefined && { model }),
        ...(description  !== undefined && { description }),
      },
      include: { documents: true },
    });
    res.json(type);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Typ nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── DELETE /api/component-types/:id ─────────────────────────────────────────
router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const type = await prisma.componentType.findUnique({
      where: { id },
      include: { documents: true },
    });
    if (!type) { res.status(404).json({ error: 'Typ nie znaleziony' }); return; }

    for (const doc of type.documents) {
      await deleteFromCloudinary(doc.url, 'raw');
      await cleanEmptyCloudinaryFolders(doc.url); // FEATURE #5
    }

    await prisma.componentType.delete({ where: { id } });
    res.json({ message: 'Typ podzespołu usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── POST /api/component-types/:id/docs ──────────────────────────────────────
router.post('/:id/docs', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const componentTypeId = parseInt(req.params.id, 10);
  const { name, url, description } = req.body;
  if (!name || !url) { res.status(400).json({ error: 'Nazwa i URL są wymagane' }); return; }
  try {
    const doc = await prisma.componentTypeDocument.create({
      data: { name, url, description: description || null, componentTypeId },
    });
    const type = await prisma.componentType.findUnique({ where: { id: componentTypeId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: name,
      details:   `Typ podzespołu: ${type?.name ?? componentTypeId}`,
    });
    res.status(201).json(doc);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── DELETE /api/component-types/docs/:id ────────────────────────────────────
router.delete('/docs/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const doc = await prisma.componentTypeDocument.findUnique({ where: { id } });
    if (!doc) { res.status(404).json({ error: 'Dokument nie znaleziony' }); return; }
    await deleteFromCloudinary(doc.url, 'raw');
    await prisma.componentTypeDocument.delete({ where: { id } });
    await cleanEmptyCloudinaryFolders(doc.url); // FEATURE #5
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: doc.name,
      details:   'Dokument typu podzespołu',
    });
    res.json({ message: 'Dokument usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
