
import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { authenticate, requireAdmin, requirePermission } from '../middleware/auth.js';
import { logAction } from '../lib/audit.js';
import { appLogInfo } from '../lib/appLogger.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

function pluralizeMachineWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (count === 1) return 'maszynę';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'maszyny';
  return 'maszyn';
}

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
// Po usunięciu pliku czyścimy drzewo folderów od liścia w górę,
// zatrzymując się gdy folder nie jest pusty lub dotrzemy do korzenia.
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

  // Wyciągamy ścieżkę folderu z public_id (bez nazwy pliku)
  const folderPath = publicId.substring(0, publicId.lastIndexOf('/'));
  await deleteEmptyFolderChain(folderPath);
}

async function deleteEmptyFolderChain(folderPath: string): Promise<void> {
  if (!folderPath || !folderPath.includes('/')) return; // Nie usuwamy folderów root-level (np. "kopia-ur")

  try {
    // Sprawdź czy folder zawiera jakiekolwiek zasoby
    const [resources, subfolders] = await Promise.all([
      cloudinary.api.resources({ type: 'upload', prefix: folderPath + '/', max_results: 1 }),
      cloudinary.api.sub_folders(folderPath).catch(() => ({ folders: [] })),
    ]);

    const hasResources  = resources.resources.length > 0;
    const hasSubfolders = (subfolders as any).folders.length > 0;

    if (hasResources || hasSubfolders) return; // Folder nie jest pusty

    // Folder pusty — usuń go
    await cloudinary.api.delete_folder(folderPath);
    console.log(`Usunięto pusty folder Cloudinary: ${folderPath}`);

    // Idź poziom wyżej
    const parentPath = folderPath.substring(0, folderPath.lastIndexOf('/'));
    await deleteEmptyFolderChain(parentPath);
  } catch (err: any) {
    // Folder może już nie istnieć lub brak uprawnień — ignorujemy
    if (err?.http_code !== 404) {
      console.error(`Błąd czyszczenia folderu Cloudinary (${folderPath}):`, err?.message || err);
    }
  }
}

// ─── FEATURE #4: Wyszukiwanie z uwzględnieniem podzespołów ───────────────────
router.get('/search', async (req: Request, res: Response): Promise<void> => {
  const q = String(req.query.q || '').trim();
  if (!q) { res.json([]); return; }

  try {
    // Wyszukiwanie maszyn po własnych polach
    const machineResults = await prisma.machine.findMany({
      where: {
        OR: [
          { name:         { contains: q, mode: 'insensitive' } },
          { manufacturer: { contains: q, mode: 'insensitive' } },
          { model:        { contains: q, mode: 'insensitive' } },
          { serialNumber: { contains: q, mode: 'insensitive' } },
          { line: { name: { contains: q, mode: 'insensitive' } } },
          { line: { hall: { name: { contains: q, mode: 'insensitive' } } } },
        ],
      },
      include: {
        line: { include: { hall: { select: { id: true, name: true } } } },
      },
      orderBy: { name: 'asc' },
      take: 30,
    });

    // FEATURE #4: Wyszukiwanie maszyn przez podzespoły (nazwa lub producent)
    const componentResults = await prisma.machine.findMany({
      where: {
        components: {
          some: {
            OR: [
              { name:         { contains: q, mode: 'insensitive' } },
              { manufacturer: { contains: q, mode: 'insensitive' } },
              // Szukaj też po typie podzespołu
              { componentType: { name:         { contains: q, mode: 'insensitive' } } },
              { componentType: { manufacturer: { contains: q, mode: 'insensitive' } } },
            ],
          },
        },
      },
      include: {
        line: { include: { hall: { select: { id: true, name: true } } } },
        // Dołącz pasujące podzespoły żeby frontend mógł pokazać co pasowało
        components: {
          where: {
            OR: [
              { name:         { contains: q, mode: 'insensitive' } },
              { manufacturer: { contains: q, mode: 'insensitive' } },
              { componentType: { name:         { contains: q, mode: 'insensitive' } } },
              { componentType: { manufacturer: { contains: q, mode: 'insensitive' } } },
            ],
          },
          select: { id: true, name: true, manufacturer: true },
          take: 3, // Maks 3 pasujące podzespoły do wyświetlenia w hint
        },
      },
      orderBy: { name: 'asc' },
      take: 20,
    });

    // Deduplikacja — maszyny z obu wyników, bez powtórzeń
    const seen = new Set<number>();
    const combined: any[] = [];

    for (const m of machineResults) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        combined.push({ ...m, matchedComponents: [], matchedDocs: [] });
      }
    }

    for (const m of componentResults) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        // Wyciągamy matchedComponents z osobnego pola i czyścimy z wyniku
        const { components: matchedComponents, ...machine } = m as any;
        combined.push({ ...machine, matchedComponents, matchedDocs: [] });
      }
    }

    // Wyszukiwanie maszyn przez dokumenty (nazwa dokumentu lub globalnego DTR)
    const docResults = await prisma.machine.findMany({
      where: {
        OR: [
          {
            documents: {
              some: {
                name: { contains: q, mode: 'insensitive' },
              },
            },
          },
          {
            machineDocTypeAssignments: {
              some: {
                machineDocumentType: {
                  name: { contains: q, mode: 'insensitive' },
                },
              },
            },
          },
        ],
      },
      include: {
        line: { include: { hall: { select: { id: true, name: true } } } },
        documents: {
          where: { name: { contains: q, mode: 'insensitive' } },
          select: { id: true, name: true },
          take: 3,
        },
        machineDocTypeAssignments: {
          where: {
            machineDocumentType: {
              name: { contains: q, mode: 'insensitive' },
            },
          },
          include: {
            machineDocumentType: { select: { id: true, name: true } },
          },
          take: 3,
        },
      },
      orderBy: { name: 'asc' },
      take: 20,
    });

    for (const m of docResults) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        const { documents, machineDocTypeAssignments, ...machine } = m as any;
        const matchedDocs = [
          ...(documents || []).map((d: any) => d.name),
          ...(machineDocTypeAssignments || []).map((a: any) => a.machineDocumentType.name),
        ];
        combined.push({ ...machine, matchedComponents: [], matchedDocs });
      }
    }

    appLogInfo('METRIC:search_query', {
      query:   q,
      results: combined.length,
      userId:  req.user?.id,
      userEmail: req.user?.email,
    });

    res.json(combined);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Usuwanie dokumentów i zdjęć maszyny (musi być przed /:id) ───────────────

// PATCH /api/machines/docs/:id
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
    const trimmed = String(description || '').trim();
    data.description = trimmed || null;
  }

  if (Object.keys(data).length === 0) {
    res.status(400).json({ error: 'Brak danych do aktualizacji dokumentu' });
    return;
  }

  try {
    const existing = await prisma.document.findUnique({ where: { id } });
    if (!existing || !existing.machineId) {
      res.status(404).json({ error: 'Dokument maszyny nie znaleziony' });
      return;
    }

    const doc = await prisma.document.update({ where: { id }, data });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'DOCUMENT',
      entityName: doc.name,
      details:   `Dokument maszyny (ID: ${id})`,
    });
    res.json(doc);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/docs/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) { res.status(404).json({ error: 'Dokument nie znaleziony' }); return; }

    await deleteFromCloudinary(doc.url, 'raw');
    await prisma.document.delete({ where: { id } });
    // FEATURE #5: Wyczyść puste foldery
    await cleanEmptyCloudinaryFolders(doc.url);

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'DOCUMENT',
      entityName: doc.name,
      details:   'Dokument maszyny',
    });

    res.json({ message: 'Dokument usunięty' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/machines/pics/:id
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
    if (!existing || !existing.machineId) {
      res.status(404).json({ error: 'Zdjęcie maszyny nie znalezione' });
      return;
    }

    const photo = await prisma.photo.update({ where: { id }, data });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'PHOTO',
      entityName: photo.caption || 'Zdjęcie maszyny',
      details:   `Zdjęcie maszyny (ID: ${id})`,
    });
    res.json(photo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/pics/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const photo = await prisma.photo.findUnique({ where: { id } });
    if (!photo) { res.status(404).json({ error: 'Zdjęcie nie znalezione' }); return; }

    await deleteFromCloudinary(photo.url, 'image');
    await prisma.photo.delete({ where: { id } });
    // FEATURE #5: Wyczyść puste foldery
    await cleanEmptyCloudinaryFolders(photo.url);

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'PHOTO',
      entityName: photo.caption || 'Zdjęcie maszyny',
      details:   'Zdjęcie maszyny',
    });

    res.json({ message: 'Zdjęcie usunięte' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Maszyny ─────────────────────────────────────────────────────────────────

router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    const machines = await prisma.machine.findMany({
      orderBy: { name: 'asc' },
      include: {
        line: {
          select: {
            id: true, name: true,
            hall: { select: { id: true, name: true } },
          },
        },
        _count: { select: { components: true, documents: true, photos: true } },
      },
    });
    res.json(machines);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const machine = await prisma.machine.findUnique({
      where: { id },
      include: {
        line: { include: { hall: { select: { id: true, name: true } } } },
        photos:    { orderBy: { createdAt: 'asc' } },
        documents: { orderBy: { createdAt: 'asc' } },
        machineDocTypeAssignments: {
          include: {
            machineDocumentType: true,
          },
          orderBy: { machineDocumentType: { name: 'asc' } },
        },
        components: {
          orderBy: { name: 'asc' },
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
              include: {
                documents: { orderBy: { createdAt: 'asc' } },
              },
            },
          },
        },
      },
    });
    if (!machine) { res.status(404).json({ error: 'Maszyna nie znaleziona' }); return; }

    appLogInfo('METRIC:machine_view', {
      
      machineId:   machine.id,
      machineName: machine.name,
      hallName:    machine.line.hall.name,
      lineName:    machine.line.name,
      userId:      req.user?.id,
      userEmail:   req.user?.email,
    });
    await logAction({
  userId:    req.user?.id,
  userEmail: req.user?.email ?? 'unknown',
  action:    'VIEW',
  entity:    'MACHINE',
  entityName: machine.name,
  details:   `${machine.line.hall.name} › ${machine.line.name}`,
});

    res.json(machine);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// POST /api/machines
router.post('/', requirePermission('canAddMachines'), async (req: Request, res: Response): Promise<void> => {
  const { name, lineId, manufacturer, model, serialNumber, yearOfManuf, description, notes } = req.body;
  if (!name || !lineId) { res.status(400).json({ error: 'Nazwa i ID linii są wymagane' }); return; }
  try {
    const machine = await prisma.machine.create({
      data: {
        name,
        lineId:       parseInt(String(lineId), 10),
        manufacturer: manufacturer || null,
        model:        model || null,
        serialNumber: serialNumber || null,
        yearOfManuf:  yearOfManuf ? parseInt(String(yearOfManuf), 10) : null,
        description:  description || null,
        notes:        notes || null,
      },
      include: {
        line: { include: { hall: { select: { id: true, name: true } } } },
      },
    });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'MACHINE',
      entityName: machine.name,
      details:   `Linia: ${machine.line.name}, Hala: ${machine.line.hall.name}`,
    });

    res.status(201).json(machine);
  } catch (err: any) {
    if (err.code === 'P2002') { res.status(409).json({ error: 'Maszyna z tym numerem seryjnym już istnieje' }); return; }
    if (err.code === 'P2003') { res.status(404).json({ error: 'Linia nie znaleziona' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/machines/bulk-move
router.patch('/bulk-move', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { machineIds, lineId } = req.body as { machineIds: number[]; lineId: number };
  if (!Array.isArray(machineIds) || machineIds.length === 0 || !lineId) {
    res.status(400).json({ error: 'machineIds (array) i lineId są wymagane' });
    return;
  }
  try {
    const result = await prisma.machine.updateMany({
      where: { id: { in: machineIds.map(Number) } },
      data:  { lineId: Number(lineId) },
    });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'MACHINE',
      entityName: `${result.count} maszyn`,
      details:   `Przeniesiono do linii ID: ${lineId}`,
    });

    res.json({ updated: result.count });
  } catch (err: any) {
    if (err.code === 'P2003') { res.status(404).json({ error: 'Linia nie znaleziona' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// POST /api/machines/bulk-delete
router.post('/bulk-delete', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { machineIds } = req.body as { machineIds: number[] };
  const ids = Array.isArray(machineIds)
    ? [...new Set(machineIds.map(id => Number(id)).filter(id => Number.isInteger(id) && id > 0))]
    : [];

  if (ids.length === 0) {
    res.status(400).json({ error: 'Tablica machineIds jest wymagana' });
    return;
  }

  try {
    const machines = await prisma.machine.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });

    if (machines.length === 0) {
      res.status(404).json({ error: 'Maszyny nie znalezione' });
      return;
    }

    const result = await prisma.machine.deleteMany({
      where: { id: { in: ids } },
    });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'MACHINE',
      entityName: `${result.count} ${pluralizeMachineWord(result.count)}`,
      details:   `Usunięto zaznaczone maszyny: ${machines.map(machine => machine.name).join(', ')}`,
    });

    res.json({ deleted: result.count });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PATCH /api/machines/:id
router.patch('/:id', requirePermission('canEditMachines'), async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, lineId, manufacturer, model, serialNumber, yearOfManuf, description, notes } = req.body;
  try {
    const before = await prisma.machine.findUnique({ where: { id } });

    const machine = await prisma.machine.update({
      where: { id },
      data: {
        ...(name         !== undefined && { name }),
        ...(lineId       !== undefined && { lineId: parseInt(String(lineId), 10) }),
        ...(manufacturer !== undefined && { manufacturer }),
        ...(model        !== undefined && { model }),
        ...(serialNumber !== undefined && { serialNumber }),
        ...(yearOfManuf  !== undefined && { yearOfManuf: yearOfManuf ? parseInt(String(yearOfManuf), 10) : null }),
        ...(description  !== undefined && { description }),
        ...(notes        !== undefined && { notes }),
      },
      include: {
        line: { include: { hall: { select: { id: true, name: true } } } },
      },
    });

    const changes: string[] = [];
    if (before) {
      if (name         !== undefined && before.name         !== name)         changes.push(`Nazwa: "${before.name}" → "${name}"`);
      if (manufacturer !== undefined && before.manufacturer !== manufacturer) changes.push(`Producent: "${before.manufacturer ?? '—'}" → "${manufacturer ?? '—'}"`);
      if (model        !== undefined && before.model        !== model)        changes.push(`Model: "${before.model ?? '—'}" → "${model ?? '—'}"`);
      if (serialNumber !== undefined && before.serialNumber !== serialNumber) changes.push(`Nr seryjny: "${before.serialNumber ?? '—'}" → "${serialNumber ?? '—'}"`);
    }

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'EDIT',
      entity:    'MACHINE',
      entityName: machine.name,
      details:   changes.length ? changes.join('; ') : 'Edycja danych',
    });

    res.json(machine);
  } catch (err: any) {
    if (err.code === 'P2025') { res.status(404).json({ error: 'Maszyna nie znaleziona' }); return; }
    if (err.code === 'P2002') { res.status(409).json({ error: 'Maszyna z tym numerem seryjnym już istnieje' }); return; }
    if (err.code === 'P2003') { res.status(404).json({ error: 'Linia nie znaleziona' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// DELETE /api/machines/:id
router.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    const machine = await prisma.machine.findUnique({ where: { id } });
    if (!machine) { res.status(404).json({ error: 'Maszyna nie znaleziona' }); return; }

    await prisma.machine.delete({ where: { id } });

    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'DELETE',
      entity:    'MACHINE',
      entityName: machine.name,
    });

    res.json({ message: 'Maszyna usunięta' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Dokumenty maszyny ────────────────────────────────────────────────────────

router.post('/:id/docs', requirePermission('canAddDocuments'), async (req: Request, res: Response): Promise<void> => {
  const machineId = parseInt(req.params.id, 10);
  const { name, url, description } = req.body;
  if (!name || !url) { res.status(400).json({ error: 'Nazwa i URL są wymagane' }); return; }
  try {
    const doc = await prisma.document.create({
      data: { name, url, description: description || null, machineId },
    });

    const machine = await prisma.machine.findUnique({ where: { id: machineId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'DOCUMENT',
      entityName: name,
      details:   `Maszyna: ${machine?.name ?? machineId}`,
    });

    res.status(201).json(doc);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Zdjęcia maszyny ─────────────────────────────────────────────────────────

router.post('/:id/pics', requirePermission('canAddPhotos'), async (req: Request, res: Response): Promise<void> => {
  const machineId = parseInt(req.params.id, 10);
  const { caption, url } = req.body;
  if (!url) { res.status(400).json({ error: 'URL jest wymagany' }); return; }
  try {
    const photo = await prisma.photo.create({
      data: { caption: caption || null, url, machineId },
    });

    const machine = await prisma.machine.findUnique({ where: { id: machineId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'PHOTO',
      entityName: caption || 'Zdjęcie',
      details:   `Maszyna: ${machine?.name ?? machineId}`,
    });

    res.status(201).json(photo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// ─── Podzespoły maszyny ───────────────────────────────────────────────────────

router.post('/:id/components', requirePermission('canAddComponents'), async (req: Request, res: Response): Promise<void> => {
  const machineId = parseInt(req.params.id, 10);
  const { name, category, manufacturer, model, serialNumber, description, notes, componentTypeId } = req.body;
  if (!name) { res.status(400).json({ error: 'Nazwa podzespołu jest wymagana' }); return; }
  try {
    const component = await prisma.component.create({
      data: {
        name,
        category:       category || 'OTHER',
        manufacturer:   manufacturer || null,
        model:          model || null,
        serialNumber:   serialNumber || null,
        description:    description || null,
        notes:          notes || null,
        machineId,
        ...(componentTypeId && {
          componentTypeId: parseInt(String(componentTypeId), 10),
        }),
      },
      include: {
        parameters: true,
        documents:  true,
        photos:     true,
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

    const machine = await prisma.machine.findUnique({ where: { id: machineId }, select: { name: true } });
    await logAction({
      userId:    req.user!.id,
      userEmail: req.user!.email,
      action:    'ADD',
      entity:    'COMPONENT',
      entityName: name,
      details:   `Maszyna: ${machine?.name ?? machineId}${componentTypeId ? ` [typ ID: ${componentTypeId}]` : ''}`,
    });

    res.status(201).json(component);
  } catch (err: any) {
    if (err.code === 'P2003') { res.status(404).json({ error: 'Maszyna nie znaleziona' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
