import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { authenticate, requireAdmin, requirePermission } from '../middleware/auth.js';
import { logAction } from '../lib/audit.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

function extractPublicId(url: string): string | null {
  try {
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

router.get('/', async (req: Request, res: Response): Promise<void> => {
  const q = String(req.query.q || '').trim();
  try {
    const manuals = await prisma.globalComponentManual.findMany({
      where: q ? {
        OR: [
          { name:        { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ],
      } : undefined,
      orderBy: { name: 'asc' },
      take: q ? 20 : undefined,
      include: {
        _count: { select: { components: true } },
      },
    });
    res.json(manuals);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.post('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { name, description, url } = req.body;
  if (!name || !url) { res.status(400).json({ error: 'Nazwa i URL są wymagane' }); return; }
  try {
    const manual = await prisma.globalComponentManual.create({
      data: {
        name,
        description: description || null,
        url,
      },
      include: {
        _count: { select: { components: true } },
      },
    });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL MANUAL] ${name}`,
    });
    res.status(201).json(manual);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.patch('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, description } = req.body;
  try {
    const manual = await prisma.globalComponentManual.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
      },
      include: {
        _count: { select: { components: true } },
      },
    });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL MANUAL] ${manual.name}`,
    });
    res.json(manual);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Manual nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const manual = await prisma.globalComponentManual.findUnique({ where: { id } });
    if (!manual) { res.status(404).json({ error: 'Manual nie znaleziony' }); return; }

    await deleteFromCloudinary(manual.url, 'raw');
    await prisma.globalComponentManual.delete({ where: { id } });
    await cleanEmptyCloudinaryFolders(manual.url);

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL MANUAL] ${manual.name}`,
    });
    res.json({ message: 'Globalny manual usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.post('/:id/assign', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const globalManualId = parseInt(req.params.id, 10);
  const { componentIds } = req.body;
  if (!Array.isArray(componentIds) || componentIds.length === 0) {
    res.status(400).json({ error: 'componentIds musi być niepustą tablicą' }); return;
  }
  try {
    const manual = await prisma.globalComponentManual.findUnique({ where: { id: globalManualId }, select: { name: true } });
    if (!manual) { res.status(404).json({ error: 'Manual nie znaleziony' }); return; }

    const normalizedComponentIds = componentIds
      .map((cid: any) => parseInt(String(cid), 10))
      .filter((cid: number) => Number.isInteger(cid) && cid > 0);

    if (!normalizedComponentIds.length) {
      res.status(400).json({ error: 'componentIds musi zawierać poprawne ID' }); return;
    }

    const result = await prisma.globalComponentManualAssignment.createMany({
      data: normalizedComponentIds.map((componentId: number) => ({ componentId, globalManualId })),
      skipDuplicates: true,
    });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL MANUAL] ${manual.name}`,
      details:   `Przypisano do ${result.count} podzespołów`,
    });

    res.json({ message: `Przypisano do ${result.count} podzespołów` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/:id/assign/:componentId', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const globalManualId = parseInt(req.params.id, 10);
  const componentId = parseInt(req.params.componentId, 10);
  try {
    const assignment = await prisma.globalComponentManualAssignment.findUnique({
      where: { componentId_globalManualId: { componentId, globalManualId } },
    });
    if (!assignment) { res.status(404).json({ error: 'Przypisanie nie znalezione' }); return; }

    await prisma.globalComponentManualAssignment.delete({
      where: { componentId_globalManualId: { componentId, globalManualId } },
    });

    const manual = await prisma.globalComponentManual.findUnique({ where: { id: globalManualId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: `[GLOBAL MANUAL] ${manual?.name ?? globalManualId}`,
      details:   `Odpięto od podzespołu ID ${componentId}`,
    });

    res.json({ message: 'Odpięto manual od podzespołu' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
