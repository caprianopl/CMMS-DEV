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
  } catch {
    return null;
  }
}

// ─── Helper: usuń plik z Cloudinary ──────────────────────────────────────────
async function deleteFromCloudinary(url: string, resourceType: 'image' | 'raw' = 'image'): Promise<void> {
  if (
    !process.env.CLOUDINARY_CLOUD_NAME ||
    !process.env.CLOUDINARY_API_KEY ||
    !process.env.CLOUDINARY_API_SECRET
  ) return;

  const publicId = extractPublicId(url);
  if (!publicId) return;

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key:    process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });

  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (err) {
    console.error(`Cloudinary destroy error (${publicId}):`, err);
  }
}

// ─── FEATURE #5: Usuwanie pustych folderów Cloudinary ────────────────────────
async function cleanEmptyCloudinaryFolders(url: string): Promise<void> {
  if (
    !process.env.CLOUDINARY_CLOUD_NAME ||
    !process.env.CLOUDINARY_API_KEY ||
    !process.env.CLOUDINARY_API_SECRET
  ) return;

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

    const hasResources  = resources.resources.length > 0;
    const hasSubfolders = (subfolders as any).folders.length > 0;

    if (hasResources || hasSubfolders) return;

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

// ─── Usuwanie parametrów, dokumentów, zdjęć (przed /:id) ──────────────────────

// DELETE /api/components/params/:id
router.delete('/params/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    await prisma.parameter.delete({ where: { id } });
    res.json({ message: 'Parametr usunięty' });
  } catch {
    res.status(404).json({ error: 'Parametr nie znaleziony' });
  }
});

// PATCH /api/components/params/:id
router.patch('/params/:id', requirePermission('canAddComponents'), async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, value, unit, sortOrder } = req.body;

  const data: {
    name?: string;
    value?: string;
    unit?: string | null;
    sortOrder?: number;
  } = {};

  if (name !== undefined) {
    const trimmed = String(name).trim();
    if (!trimmed) { res.status(400).json({ error: 'Nazwa parametru nie może być pusta' }); return; }
    data.name = trimmed;
  }

  if (value !== undefined) {
    const trimmed = String(value).trim();
    if (!trimmed) { res.status(400).json({ error: 'Wartość parametru nie może być pusta' }); return; }
    data.value = trimmed;
  }

  if (unit !== undefined) {
    const trimmed = String(unit || '').trim();
    data.unit = trimmed || null;
  }

  if (sortOrder !== undefined) {
    const parsed = parseInt(String(sortOrder), 10);
    if (Number.isNaN(parsed)) { res.status(400).json({ error: 'sortOrder musi być liczbą całkowitą' }); return; }
    data.sortOrder = parsed;
  }

  if (Object.keys(data).length === 0) {
    res.status(400).json({ error: 'Brak danych do aktualizacji parametru' });
    return;
  }

  try {
    const param = await prisma.parameter.update({
      where: { id },
      data,
      include: {
        component: { select: { id: true, name: true } },
      },
    });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'COMPONENT',
      entityName: param.name,
      details:   `Podzespół: ${param.component.name} (ID: ${param.component.id})`,
    });

    res.json(param);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Parametr nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// DELETE /api/components/docs/:id
router.delete('/docs/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) { res.status(404).json({ error: 'Dokument nie znaleziony' }); return; }

    await deleteFromCloudinary(doc.url, 'raw');
    await prisma.document.delete({ where: { id } });
    // FEATURE #5
    await cleanEmptyCloudinaryFolders(doc.url);

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: doc.name,
      details:   'Dokument podzespołu',
    });

    res.json({ message: 'Dokument usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/components/docs/:id
router.patch('/docs/:id', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, url, description } = req.body;

  const data: {
    name?: string;
    url?: string;
    description?: string | null;
  } = {};

  if (name !== undefined) {
    const trimmed = String(name).trim();
    if (!trimmed) { res.status(400).json({ error: 'Nazwa dokumentu nie może być pusta' }); return; }
    data.name = trimmed;
  }
  if (url !== undefined) {
    const trimmed = String(url).trim();
    if (!trimmed) { res.status(400).json({ error: 'URL dokumentu nie może być pusty' }); return; }
    data.url = trimmed;
  }
  if (description !== undefined) {
    data.description = String(description || '').trim() || null;
  }

  if (Object.keys(data).length === 0) {
    res.status(400).json({ error: 'Brak danych do aktualizacji dokumentu' });
    return;
  }

  try {
    const doc = await prisma.document.update({ where: { id }, data });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'DOCUMENT',
      entityName: doc.name,
      details:   `Dokument podzespołu (ID: ${id})`,
    });
    res.json(doc);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Dokument nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// DELETE /api/components/pics/:id
router.delete('/pics/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const photo = await prisma.photo.findUnique({ where: { id } });
    if (!photo || !photo.componentId) { res.status(404).json({ error: 'Zdjęcie podzespołu nie znalezione' }); return; }

    await deleteFromCloudinary(photo.url, 'image');
    await prisma.photo.delete({ where: { id } });
    await cleanEmptyCloudinaryFolders(photo.url);

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'PHOTO',
      entityName: photo.caption || 'Zdjęcie podzespołu',
      details:   `Zdjęcie podzespołu (ID: ${id})`,
    });

    res.json({ message: 'Zdjęcie usunięte' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/components/pics/:id
router.patch('/pics/:id', requirePermission('canAddPhotos'), async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { caption, url } = req.body;

  const data: {
    caption?: string | null;
    url?: string;
  } = {};

  if (caption !== undefined) {
    const trimmed = String(caption || '').trim();
    data.caption = trimmed || null;
  }
  if (url !== undefined) {
    const trimmed = String(url).trim();
    if (!trimmed) { res.status(400).json({ error: 'URL zdjęcia nie może być pusty' }); return; }
    data.url = trimmed;
  }

  if (Object.keys(data).length === 0) {
    res.status(400).json({ error: 'Brak danych do aktualizacji zdjęcia' });
    return;
  }

  try {
    const existing = await prisma.photo.findUnique({ where: { id } });
    if (!existing || !existing.componentId) {
      res.status(404).json({ error: 'Zdjęcie podzespołu nie znalezione' });
      return;
    }

    const photo = await prisma.photo.update({ where: { id }, data });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'PHOTO',
      entityName: photo.caption || 'Zdjęcie podzespołu',
      details:   `Zdjęcie podzespołu (ID: ${id})`,
    });
    res.json(photo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Wyszukiwanie podzespołów (dla trybu "Skopiuj istniejący") ───────────────
// MUSI być przed router.get('/:id') żeby Express nie traktował "search" jako :id
router.get('/search', async (req: Request, res: Response): Promise<void> => {
  const q               = String(req.query.q || '').trim();
  const excludeMachineId = req.query.excludeMachineId
    ? parseInt(String(req.query.excludeMachineId), 10)
    : null;

  if (!q || q.length < 2) { res.json([]); return; }

  try {
    const components = await prisma.component.findMany({
      where: {
        AND: [
          excludeMachineId ? { machineId: { not: excludeMachineId } } : {},
          {
            OR: [
              { name:         { contains: q, mode: 'insensitive' } },
              { manufacturer: { contains: q, mode: 'insensitive' } },
              { model:        { contains: q, mode: 'insensitive' } },
              { componentType: { name: { contains: q, mode: 'insensitive' } } },
            ],
          },
        ],
      },
      include: {
        machine:       { select: { id: true, name: true } },
        componentType: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
      take: 25,
    });
    res.json(components);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Podzespół ────────────────────────────────────────────────────────────────

router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const component = await prisma.component.findUnique({
      where: { id },
      include: {
        parameters: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        documents:  { orderBy: { createdAt: 'asc' } },
        photos:     { orderBy: { createdAt: 'asc' } },
        globalManualAssignments: {
          include: {
            globalManual: true,
          },
          orderBy: { globalManual: { name: 'asc' } },
        },
        machine:    { select: { id: true, name: true } },
        componentType: {
          include: {
            documents: { orderBy: { createdAt: 'asc' } },
          },
        },
      },
    });
    if (!component) { res.status(404).json({ error: 'Podzespół nie znaleziony' }); return; }
    res.json(component);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.patch('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, category, manufacturer, model, serialNumber, description, notes, componentTypeId } = req.body;
  try {
    const component = await prisma.component.update({
      where: { id },
      data: {
        ...(name            !== undefined && { name }),
        ...(category        !== undefined && { category }),
        ...(manufacturer    !== undefined && { manufacturer }),
        ...(model           !== undefined && { model }),
        ...(serialNumber    !== undefined && { serialNumber }),
        ...(description     !== undefined && { description }),
        ...(notes           !== undefined && { notes }),
        ...(componentTypeId !== undefined && {
          componentTypeId: componentTypeId
            ? parseInt(String(componentTypeId), 10) : null,
        }),
      },
      include: {
        parameters: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        documents:  { orderBy: { createdAt: 'asc' } },
        photos:     { orderBy: { createdAt: 'asc' } },
        globalManualAssignments: {
          include: {
            globalManual: true,
          },
          orderBy: { globalManual: { name: 'asc' } },
        },
        componentType: {
          include: { documents: { orderBy: { createdAt: 'asc' } } },
        },
      },
    });
    res.json(component);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Podzespół nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const component = await prisma.component.findUnique({ where: { id } });
    if (!component) { res.status(404).json({ error: 'Podzespół nie znaleziony' }); return; }

    await prisma.component.delete({ where: { id } });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'COMPONENT',
      entityName: component.name,
    });

    res.json({ message: 'Podzespół usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Parametry ────────────────────────────────────────────────────────────────

router.post('/:id/params', requirePermission('canAddComponents'), async (req: Request, res: Response): Promise<void> => {
  const componentId = parseInt(req.params.id, 10);
  const { name, value, unit, sortOrder } = req.body;
  if (!name || value === undefined || value === '') {
    res.status(400).json({ error: 'Nazwa i wartość parametru są wymagane' });
    return;
  }
  try {
    const param = await prisma.parameter.create({
      data: {
        name,
        value:     String(value),
        unit:      unit || null,
        sortOrder: sortOrder !== undefined ? parseInt(String(sortOrder), 10) : 0,
        componentId,
      },
    });
    res.status(201).json(param);
  } catch (err: any) {
    if (err.code === 'P2003') { res.status(404).json({ error: 'Podzespół nie znaleziony' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Klonowanie podzespołu na wiele maszyn ───────────────────────────────────

router.post('/:id/clone-to-machines', requirePermission('canAddComponents'), async (req: Request, res: Response): Promise<void> => {
  const sourceComponentId = parseInt(req.params.id, 10);
  const { machineIds } = req.body as { machineIds?: number[] };

  if (!Array.isArray(machineIds) || machineIds.length === 0) {
    res.status(400).json({ error: 'machineIds musi być niepustą tablicą' });
    return;
  }

  const parsedMachineIds = machineIds.map(mid => parseInt(String(mid), 10));
  const validMachineIds = parsedMachineIds.filter(mid => !Number.isNaN(mid) && mid > 0);
  const targetMachineIds = [...new Set(validMachineIds)];
  if (targetMachineIds.length === 0) {
    res.status(400).json({ error: 'machineIds musi zawierać poprawne ID maszyn' });
    return;
  }

  try {
    const source = await prisma.component.findUnique({
      where: { id: sourceComponentId },
      include: {
        parameters: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        documents: { orderBy: { createdAt: 'asc' } },
        photos: { orderBy: { createdAt: 'asc' } },
        globalManualAssignments: {
          orderBy: { id: 'asc' },
          select: { globalManualId: true },
        },
        machine: { select: { id: true, name: true } },
      },
    });
    if (!source) {
      res.status(404).json({ error: 'Źródłowy podzespół nie znaleziony' });
      return;
    }

    const targetMachines = await prisma.machine.findMany({
      where: { id: { in: targetMachineIds } },
      select: {
        id: true,
        name: true,
        line: { select: { name: true, hall: { select: { name: true } } } },
      },
      orderBy: { name: 'asc' },
    });
    if (targetMachines.length !== targetMachineIds.length) {
      const existingIds = new Set(targetMachines.map(m => m.id));
      const missing = targetMachineIds.filter(id => !existingIds.has(id));
      res.status(404).json({ error: `Nie znaleziono maszyn o ID: ${missing.join(', ')}` });
      return;
    }

    const existingOnTargets = await prisma.component.findMany({
      where: {
        machineId: { in: targetMachineIds },
        name: source.name,
        componentTypeId: source.componentTypeId,
      },
      select: { machineId: true },
    });
    const existingMap = new Set(existingOnTargets.map(c => c.machineId));

    const machineMap = new Map(targetMachines.map(m => [m.id, m]));
    const created: Array<{ machineId: number; machineName: string; componentId: number }> = [];
    const skipped: Array<{ machineId: number; machineName: string; reason: string }> = [];

    await prisma.$transaction(async (tx) => {
      for (const targetMachineId of targetMachineIds) {
        const machine = machineMap.get(targetMachineId);
        if (!machine) continue;

        if (existingMap.has(targetMachineId)) {
          skipped.push({
            machineId: targetMachineId,
            machineName: machine.name,
            reason: 'Podzespół o tej samej nazwie i typie już istnieje na tej maszynie',
          });
          continue;
        }

        const cloned = await tx.component.create({
          data: {
            name: source.name,
            category: source.category,
            manufacturer: source.manufacturer,
            model: source.model,
            serialNumber: source.serialNumber,
            description: source.description,
            notes: source.notes,
            componentTypeId: source.componentTypeId,
            machineId: targetMachineId,
          },
          select: { id: true },
        });

        if (source.parameters.length > 0) {
          await tx.parameter.createMany({
            data: source.parameters.map(p => ({
              name: p.name,
              value: p.value,
              unit: p.unit,
              sortOrder: p.sortOrder,
              componentId: cloned.id,
            })),
          });
        }

        if (source.documents.length > 0) {
          await tx.document.createMany({
            data: source.documents.map(d => ({
              name: d.name,
              url: d.url,
              description: d.description,
              componentId: cloned.id,
            })),
          });
        }

        if (source.photos.length > 0) {
          // Kopiujemy referencję URL (bez reuploadu) zgodnie z wymaganiem.
          await tx.photo.createMany({
            data: source.photos.map(p => ({
              caption: p.caption,
              url: p.url,
              componentId: cloned.id,
            })),
          });
        }

        if (source.globalManualAssignments.length > 0) {
          await tx.globalComponentManualAssignment.createMany({
            data: source.globalManualAssignments.map(a => ({
              componentId: cloned.id,
              globalManualId: a.globalManualId,
            })),
          });
        }

        created.push({
          machineId: targetMachineId,
          machineName: machine.name,
          componentId: cloned.id,
        });
      }
    });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'COMPONENT',
      entityName: source.name,
      details:   `Kopiowanie podzespołu z maszyny "${source.machine.name}" na ${created.length} maszyn(y), pominięto: ${skipped.length}`,
    });

    res.status(201).json({
      sourceComponentId,
      copiedDefaults: {
        componentFields: ['name', 'category', 'manufacturer', 'model', 'serialNumber', 'description', 'notes', 'componentTypeId'],
        parameterFields: ['name', 'value', 'unit', 'sortOrder'],
        documentFields: ['name', 'url', 'description'],
        photoFields: ['caption', 'url'],
        globalManualAssignmentFields: ['globalManualId'],
      },
      warnings: [
        'Zdjęcia są klonowane przez referencję URL (bez reuploadu); usunięcie źródłowego pliku może unieważnić kopie.',
      ],
      createdCount: created.length,
      skippedCount: skipped.length,
      created,
      skipped,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Dokumenty podzespołu ─────────────────────────────────────────────────────

router.post('/:id/docs', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const componentId = parseInt(req.params.id, 10);
  const { name, url, description } = req.body;
  if (!name || !url) { res.status(400).json({ error: 'Nazwa i URL są wymagane' }); return; }
  try {
    const doc = await prisma.document.create({
      data: { name, url, description: description || null, componentId },
    });

    const component = await prisma.component.findUnique({ where: { id: componentId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: name,
      details:   `Podzespół: ${component?.name ?? componentId}`,
    });

    res.status(201).json(doc);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Zdjęcia podzespołu ───────────────────────────────────────────────────────

router.post('/:id/pics', requirePermission('canAddPhotos'), async (req: Request, res: Response): Promise<void> => {
  const componentId = parseInt(req.params.id, 10);
  const { caption, url } = req.body;
  if (!url) { res.status(400).json({ error: 'URL jest wymagany' }); return; }
  try {
    const photo = await prisma.photo.create({
      data: { caption: caption || null, url, componentId },
    });

    const component = await prisma.component.findUnique({ where: { id: componentId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'PHOTO',
      entityName: caption || 'Zdjęcie',
      details:   `Podzespół: ${component?.name ?? componentId}`,
    });

    res.status(201).json(photo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
