import { Router, Request, Response } from 'express';
import { authenticate } from '../middleware/auth.js';
import { appLog } from '../lib/appLogger.js';
import { logAction } from '../lib/audit.js';

const router = Router();

router.use(authenticate);

// POST /api/metrics
// Frontend wysyła zdarzenia użytkownika
router.post('/', async (req: Request, res: Response): Promise<void> => {
  const { event, data } = req.body as {
    event: string;
    data?: Record<string, unknown>;
  };

  if (!event) {
    res.status(400).json({ error: 'Brak nazwy zdarzenia' });
    return;
  }

  const ALLOWED_EVENTS = [
    'lightbox_open',     // otwarcie zdjęcia lub dokumentu
    'search_query',      // użycie wyszukiwarki
    'credentials_view',  // otwarcie sekcji loginów i haseł
    'component_expand',  // rozwinięcie karty podzespołu
  ];

  if (!ALLOWED_EVENTS.includes(event)) {
    res.status(400).json({ error: 'Nieznane zdarzenie' });
    return;
  }

  // Zawsze loguj technicznie (AppLog)
  await appLog('INFO', `METRIC:${event}`, {
    ...data,
    userId:    req.user?.id,
    userEmail: req.user?.email,
  });

  // Loguj do dziennika zdarzeń (AuditLog)
  const userId    = req.user?.id;
  const userEmail = req.user?.email ?? 'unknown';

  switch (event) {

    case 'lightbox_open': {
      const isDoc      = String(data?.type ?? '') === 'dokument';
      const caption    = String(data?.caption ?? '');
      const machineName = String(data?.machineName ?? '');
      await logAction({
        userId,
        userEmail,
        action:     'VIEW',
        entity:     isDoc ? 'DOCUMENT' : 'PHOTO',
        entityName: caption || (isDoc ? 'Dokument' : 'Zdjęcie'),
        details:    machineName ? `Maszyna: ${machineName}` : undefined,
      });
      break;
    }

    case 'search_query': {
      const query = String(data?.query ?? '').trim();
      const count = data?.resultsCount !== undefined
        ? `Wyniki: ${data.resultsCount}`
        : undefined;
      if (query) {
        await logAction({
          userId,
          userEmail,
          action:     'SEARCH',
          entity:     'MACHINE',
          entityName: query,
          details:    count,
        });
      }
      break;
    }

    case 'credentials_view':
      await logAction({
        userId,
        userEmail,
        action:     'VIEW',
        entity:     'CREDENTIALS',
        entityName: 'Sekcja haseł',
      });
      break;

    case 'component_expand': {
      const compName    = String(data?.componentName ?? '');
      const machineName = String(data?.machineName ?? '');
      await logAction({
        userId,
        userEmail,
        action:     'VIEW',
        entity:     'COMPONENT',
        entityName: compName || 'Podzespół',
        details:    machineName ? `Maszyna: ${machineName}` : undefined,
      });
      break;
    }
  }

  res.json({ ok: true });
});

export default router;