import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, requireAdmin, requirePermission } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

router.use(authenticate);

function toParamKey(seed: string): string {
  return seed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

type TemplateParamInput = { paramKey?: string | null; name?: string | null; type?: string | null };
type NormalizedTemplateParam = { key: string; rawKey: string; type: string };
type ParamDisplayDef = { paramKey: string; name: string; unit: string | null; type: string };

function normalizeTemplateParamDefs(raw: TemplateParamInput[]): NormalizedTemplateParam[] {
  const used = new Set<string>();
  return raw.map((p, idx) => {
    const rawKey = String(p?.paramKey ?? '').trim();
    const name = String(p?.name ?? '').trim();
    const base = toParamKey(rawKey || name) || `p${idx + 1}`;
    let key = base;
    let suffix = 2;
    while (used.has(key)) {
      key = `${base}_${suffix}`;
      suffix += 1;
    }
    used.add(key);
    return {
      key,
      rawKey,
      type: String(p?.type || 'text').trim() === 'number' ? 'number' : 'text',
    };
  });
}

function sanitizeStoredParams(raw: unknown): Record<string, unknown> {
  return (raw && typeof raw === 'object' && !Array.isArray(raw))
    ? raw as Record<string, unknown>
    : {};
}

function readParamByAliases(values: Record<string, unknown>, aliases: string[]): string {
  for (const alias of aliases) {
    if (alias && alias in values) return String(values[alias] ?? '').trim();
  }
  return '';
}

function mapIncomingParamsToTemplate(
  incoming: Record<string, unknown>,
  defs: NormalizedTemplateParam[]
): { cleanParams: Record<string, string>; error: string | null } {
  const aliasToKey = new Map<string, string>();
  const typeByKey = new Map<string, string>();
  defs.forEach((def) => {
    aliasToKey.set(def.key, def.key);
    if (def.rawKey) aliasToKey.set(def.rawKey, def.key);
    typeByKey.set(def.key, def.type || 'text');
  });

  const cleanParams: Record<string, string> = {};
  for (const [incomingKey, value] of Object.entries(incoming)) {
    const mappedKey = aliasToKey.get(incomingKey);
    if (!mappedKey) {
      return { cleanParams: {}, error: `Przesłano nieobsługiwany parametr urządzenia: ${incomingKey}` };
    }
    const strValue = String(value ?? '').trim();
    if (typeByKey.get(mappedKey) === 'number' && strValue !== '' && !Number.isFinite(Number(strValue))) {
      return { cleanParams: {}, error: `Parametr ${mappedKey} musi być liczbą` };
    }
    cleanParams[mappedKey] = strValue;
  }
  return { cleanParams, error: null };
}

router.get('/categories', async (_req: Request, res: Response): Promise<void> => {
  try {
    const categories = await prisma.equipmentCategory.findMany({
      orderBy: { name: 'asc' },
      include: {
        templates: {
          orderBy: { name: 'asc' },
          include: { parameters: { orderBy: { sortOrder: 'asc' } } },
        },
        equipment: {
          orderBy: { name: 'asc' },
          include: {
            template: {
              select: {
                id: true,
                name: true,
                parameters: { orderBy: { sortOrder: 'asc' } },
              },
            },
          },
        },
      },
    });
    const normalizedCategories = categories.map((category) => {
      const normalizedTemplates = (category.templates || []).map((template) => {
        const defs = normalizeTemplateParamDefs((template.parameters || []).map((p) => ({
          paramKey: p.paramKey,
          name: p.name,
          type: p.type,
        })));
        return {
          ...template,
          parameters: (template.parameters || []).map((p, idx) => ({
            ...p,
            paramKey: defs[idx]?.key || p.paramKey,
          })),
        };
      });

      return {
        ...category,
        templates: normalizedTemplates,
        equipment: (category.equipment || []).map((item) => {
          const rawParams = sanitizeStoredParams(item.parameters);
          const templateParams = (item.template?.parameters || []).map((p) => ({
            paramKey: p.paramKey,
            name: p.name,
            type: p.type,
          }));
          const defs = normalizeTemplateParamDefs(templateParams);
          const normalizedItemParams: Record<string, string> = {};
          defs.forEach((def) => {
            normalizedItemParams[def.key] = readParamByAliases(rawParams, [def.key, def.rawKey]);
          });
          return {
            ...item,
            parameters: normalizedItemParams,
            template: item.template
              ? {
                ...item.template,
                parameters: (item.template.parameters || []).map((p, idx) => ({
                  ...p,
                  paramKey: defs[idx]?.key || p.paramKey,
                })),
              }
              : item.template,
          };
        }),
      };
    });
    res.json(normalizedCategories);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.post('/categories', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { name, description, icon } = req.body;
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Nazwa kategorii jest wymagana' });
    return;
  }
  try {
    const category = await prisma.equipmentCategory.create({
      data: {
        name: String(name).trim(),
        description: description ? String(description).trim() : null,
        icon: icon ? String(icon).trim() : null,
      },
    });
    res.status(201).json(category);
  } catch (err: any) {
    if (err.code === 'P2002') {
      res.status(409).json({ error: 'Kategoria o tej nazwie już istnieje' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/categories/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    await prisma.equipmentCategory.delete({ where: { id } });
    res.json({ message: 'Kategoria usunięta' });
  } catch {
    res.status(404).json({ error: 'Kategoria nie znaleziona' });
  }
});

router.patch('/categories/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, description, icon } = req.body;
  try {
    const category = await prisma.equipmentCategory.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(description !== undefined && { description: description ? String(description).trim() : null }),
        ...(icon !== undefined && { icon: icon ? String(icon).trim() : null }),
      },
    });
    res.json(category);
  } catch (err: any) {
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'Kategoria nie znaleziona' });
      return;
    }
    if (err.code === 'P2002') {
      res.status(409).json({ error: 'Kategoria o tej nazwie już istnieje' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

function normalizeParameters(raw: unknown): { paramKey: string; name: string; unit: string | null; type: string; sortOrder: number }[] {
  if (!Array.isArray(raw)) return [];
  const used = new Set<string>();
  return raw
    .map((p, idx) => {
      const name = String((p as any)?.name || '').trim();
      const rawKey = String((p as any)?.id || (p as any)?.paramKey || '').trim();
      const base = toParamKey(rawKey || name) || `p${idx + 1}`;
      let paramKey = base;
      let n = 2;
      while (used.has(paramKey)) {
        paramKey = `${base}_${n}`;
        n += 1;
      }
      used.add(paramKey);
      return {
        paramKey,
        name,
        unit: (p as any)?.unit ? String((p as any).unit).trim() : null,
        type: String((p as any)?.type || 'text').trim() || 'text',
        sortOrder: Number.isFinite(Number((p as any)?.sortOrder)) ? Number((p as any)?.sortOrder) : idx,
      };
    })
    .filter((p) => p.name);
}

router.post('/templates', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { categoryId, name, parameters } = req.body;
  if (!categoryId || !name || !String(name).trim()) {
    res.status(400).json({ error: 'categoryId i nazwa szablonu są wymagane' });
    return;
  }
  const normalized = normalizeParameters(parameters);
  try {
    const template = await prisma.equipmentTemplate.create({
      data: {
        categoryId: Number(categoryId),
        name: String(name).trim(),
        parameters: {
          create: normalized,
        },
      },
      include: { parameters: { orderBy: { sortOrder: 'asc' } } },
    });
    res.status(201).json(template);
  } catch (err: any) {
    if (err.code === 'P2003') {
      res.status(404).json({ error: 'Kategoria nie znaleziona' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.patch('/templates/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { name, parameters } = req.body;
  const normalized = normalizeParameters(parameters);
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.equipmentTemplate.update({
        where: { id },
        data: {
          ...(name !== undefined && { name: String(name).trim() }),
        },
      });
      if (Array.isArray(parameters)) {
        await tx.equipmentTemplateParameter.deleteMany({ where: { templateId: id } });
        if (normalized.length) {
          await tx.equipmentTemplateParameter.createMany({
            data: normalized.map((p) => ({ ...p, templateId: id })),
          });
        }
      }
      return tx.equipmentTemplate.findUnique({
        where: { id },
        include: { parameters: { orderBy: { sortOrder: 'asc' } } },
      });
    });
    res.json(updated);
  } catch (err: any) {
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'Szablon nie znaleziony' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/templates/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  try {
    await prisma.equipmentTemplate.delete({ where: { id } });
    res.json({ message: 'Szablon usunięty' });
  } catch {
    res.status(404).json({ error: 'Szablon nie znaleziony' });
  }
});

router.post('/', requirePermission('canManageEquipment'), async (req: Request, res: Response): Promise<void> => {
  const { categoryId, templateId, name, location, parameters } = req.body;
  if (!categoryId || !templateId || !name || !String(name).trim()) {
    res.status(400).json({ error: 'categoryId, templateId i nazwa urządzenia są wymagane' });
    return;
  }
  try {
    const template = await prisma.equipmentTemplate.findUnique({
      where: { id: Number(templateId) },
      select: {
        id: true,
        categoryId: true,
        parameters: { orderBy: { sortOrder: 'asc' }, select: { paramKey: true, name: true, type: true } },
      },
    });
    if (!template || template.categoryId !== Number(categoryId)) {
      res.status(400).json({ error: 'Szablon nie należy do wybranej kategorii' });
      return;
    }

    const defs = normalizeTemplateParamDefs(template.parameters);
    if (!defs.length) {
      res.status(400).json({ error: 'Wybrana kategoria nie ma skonfigurowanych parametrów' });
      return;
    }

    const incomingParams = sanitizeStoredParams(parameters);
    const { cleanParams, error } = mapIncomingParamsToTemplate(incomingParams, defs);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    defs.forEach((def) => {
      if (!(def.key in cleanParams)) cleanParams[def.key] = '';
    });
    const equipment = await prisma.equipment.create({
      data: {
        categoryId: Number(categoryId),
        templateId: Number(templateId),
        name: String(name).trim(),
        location: location ? String(location).trim() : null,
        parameters: cleanParams,
      },
    });
    res.status(201).json(equipment);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.patch('/:id', requirePermission('canManageEquipment'), async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  const { categoryId, templateId, name, location, parameters } = req.body;
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Nieprawidłowe ID urządzenia' });
    return;
  }
  if (name !== undefined && !String(name).trim()) {
    res.status(400).json({ error: 'Nazwa urządzenia nie może być pusta' });
    return;
  }
  try {
    const existing = await prisma.equipment.findUnique({
      where: { id },
      select: { id: true, categoryId: true, templateId: true, parameters: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Urządzenie nie znalezione' });
      return;
    }
    const nextCategoryId = categoryId !== undefined ? Number(categoryId) : existing.categoryId;
    const nextTemplateId = templateId !== undefined ? Number(templateId) : existing.templateId;
    if (!Number.isFinite(nextCategoryId) || !Number.isFinite(nextTemplateId)) {
      res.status(400).json({ error: 'Nieprawidłowa kategoria lub szablon' });
      return;
    }

    const template = await prisma.equipmentTemplate.findUnique({
      where: { id: nextTemplateId },
      select: {
        id: true,
        categoryId: true,
        parameters: { orderBy: { sortOrder: 'asc' }, select: { paramKey: true, name: true, unit: true, type: true } },
      },
    });
    if (!template || template.categoryId !== nextCategoryId) {
      res.status(400).json({ error: 'Szablon nie należy do wybranej kategorii' });
      return;
    }

    const defs = normalizeTemplateParamDefs(template.parameters);
    if (!defs.length) {
      res.status(400).json({ error: 'Wybrana kategoria nie ma skonfigurowanych parametrów' });
      return;
    }

    const incomingParams = (parameters && typeof parameters === 'object' && !Array.isArray(parameters))
      ? parameters as Record<string, unknown>
      : null;
    let cleanParams: Record<string, string> = {};
    const oldParams = sanitizeStoredParams(existing.parameters);
    const isSameTemplate = nextTemplateId === existing.templateId;

    if (incomingParams) {
      if (isSameTemplate) {
        defs.forEach((def) => {
          cleanParams[def.key] = readParamByAliases(oldParams, [def.key, def.rawKey]);
        });
      }
      const { cleanParams: mappedParams, error } = mapIncomingParamsToTemplate(incomingParams, defs);
      if (error) {
        res.status(400).json({ error });
        return;
      }
      for (const [key, value] of Object.entries(mappedParams)) {
        cleanParams[key] = value;
      }
      if (!isSameTemplate) {
        defs.forEach((def) => {
          if (!(def.key in cleanParams)) cleanParams[def.key] = '';
        });
      }
    } else if (nextTemplateId === existing.templateId) {
      defs.forEach((def) => {
        cleanParams[def.key] = readParamByAliases(oldParams, [def.key, def.rawKey]);
      });
    } else {
      defs.forEach((def) => { cleanParams[def.key] = ''; });
    }

    const equipment = await prisma.equipment.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(location !== undefined && { location: location ? String(location).trim() : null }),
        categoryId: nextCategoryId,
        templateId: nextTemplateId,
        parameters: cleanParams,
      },
    });
    res.json(equipment);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

router.delete('/:id', requirePermission('canManageEquipment'), async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Nieprawidłowe ID urządzenia' });
    return;
  }
  try {
    await prisma.equipment.delete({ where: { id } });
    res.json({ message: 'Urządzenie usunięte' });
  } catch (err: any) {
    if (err?.code === 'P2025') {
      res.status(404).json({ error: 'Urządzenie nie znalezione' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

export default router;
