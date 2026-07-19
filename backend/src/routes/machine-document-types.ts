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
    // Sprawdź czy host URL to *.cloudinary.com (nie tylko substring)
    if (!/^https?:\/\/[^/]*\.cloudinary\.com\//.test(url)) return null;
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

// ─── GET /api/machine-document-types?q= ──────────────────────────────────────
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const q = String(req.query.q || '').trim();
  try {
    const types = await prisma.machineDocumentType.findMany({
      where: q ? {
        OR: [
          { name:        { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ],
      } : undefined,
      orderBy: { name: 'asc' },
      take: 20,
      include: {
        _count: { select: { machines: true } },
      },
    });
    res.json(types);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── GET /api/machine-document-types/:id ─────────────────────────────────────
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const type = await prisma.machineDocumentType.findUnique({
      where: { id },
      include: {
        machines: {
          include: {
            machine: {
              select: {
                id: true,
                name: true,
                manufacturer: true,
                model: true,
                line: { include: { hall: { select: { id: true, name: true } } } },
              },
            },
          },
          orderBy: { machine: { name: 'asc' } },
        },
        _count: { select: { machines: true } },
      },
    });
    if (!type) { res.status(404).json({ error: 'Typ dokumentu nie znaleziony' }); return; }
    res.json(type);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── POST /api/machine-document-types ────────────────────────────────────────
router.post('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { name, description, url, machineIds } = req.body;
  if (!name || !url) { res.status(400).json({ error: 'Nazwa i URL są wymagane' }); return; }
  try {
    const type = await prisma.machineDocumentType.create({
      data: {
        name,
        description: description || null,
        url,
        ...(Array.isArray(machineIds) && machineIds.length > 0 ? {
          machines: {
            create: machineIds.map((mid: number) => ({ machineId: mid })),
          },
        } : {}),
      },
      include: {
        _count: { select: { machines: true } },
      },
    });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL DTR] ${name}`,
    });
    res.status(201).json(type);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── PATCH /api/machine-document-types/:id ───────────────────────────────────
router.patch('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, description } = req.body;
  try {
    const type = await prisma.machineDocumentType.update({
      where: { id },
      data: {
        ...(name        !== undefined && { name }),
        ...(description !== undefined && { description }),
      },
      include: { _count: { select: { machines: true } } },
    });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL DTR] ${type.name}`,
    });
    res.json(type);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Typ dokumentu nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── DELETE /api/machine-document-types/:id ──────────────────────────────────
router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const type = await prisma.machineDocumentType.findUnique({ where: { id } });
    if (!type) { res.status(404).json({ error: 'Typ dokumentu nie znaleziony' }); return; }

    await deleteFromCloudinary(type.url, 'raw');
    await prisma.machineDocumentType.delete({ where: { id } });
    await cleanEmptyCloudinaryFolders(type.url);

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL DTR] ${type.name}`,
    });
    res.json({ message: 'Globalny DTR usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── POST /api/machine-document-types/:id/assign ─────────────────────────────
router.post('/:id/assign', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const machineDocumentTypeId = parseInt(req.params.id, 10);
  const { machineIds } = req.body;
  if (!Array.isArray(machineIds) || machineIds.length === 0) {
    res.status(400).json({ error: 'machineIds musi być niepustą tablicą' }); return;
  }
  try {
    const type = await prisma.machineDocumentType.findUnique({ where: { id: machineDocumentTypeId }, select: { name: true } });
    if (!type) { res.status(404).json({ error: 'Typ dokumentu nie znaleziony' }); return; }

    // Użyj createMany z skipDuplicates dla efektywności
    const result = await prisma.machineDocumentTypeAssignment.createMany({
      data: machineIds.map((mid: number) => ({ machineId: mid, machineDocumentTypeId })),
      skipDuplicates: true,
    });

    const created = result.count;

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL DTR] ${type.name}`,
      details:   `Przypisano do ${created} maszyn`,
    });

    res.json({ message: `Przypisano do ${created} maszyn` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── DELETE /api/machine-document-types/:id/assign/:machineId ────────────────
router.delete('/:id/assign/:machineId', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const machineDocumentTypeId = parseInt(req.params.id, 10);
  const machineId = parseInt(req.params.machineId, 10);
  try {
    const assignment = await prisma.machineDocumentTypeAssignment.findUnique({
      where: { machineId_machineDocumentTypeId: { machineId, machineDocumentTypeId } },
    });
    if (!assignment) { res.status(404).json({ error: 'Przypisanie nie znalezione' }); return; }

    await prisma.machineDocumentTypeAssignment.delete({
      where: { machineId_machineDocumentTypeId: { machineId, machineDocumentTypeId } },
    });

    const type = await prisma.machineDocumentType.findUnique({ where: { id: machineDocumentTypeId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL DTR] ${type?.name ?? machineDocumentTypeId}`,
      details:   `Odpięto od maszyny ID ${machineId}`,
    });

    res.json({ message: 'Odpięto dokument od maszyny' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
