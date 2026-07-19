import { Router, Request, Response } from 'express';
import multer, { FileFilterCallback } from 'multer';
import { v2 as cloudinary, UploadApiErrorResponse, UploadApiResponse } from 'cloudinary';
import { PrismaClient } from '@prisma/client';
import { authenticate, requirePermission } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

const MAX_UPLOAD_SIZE_BYTES = (parseInt(process.env.MAX_UPLOAD_SIZE_MB || '20', 10)) * 1024 * 1024;

// Konfiguracja Cloudinary ze zmiennych środowiskowych
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

function isCloudinaryConfigured(): boolean {
  return !!(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
}

// Dozwolone typy plików
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const ALLOWED_DOC_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

// Multer – pamięć RAM, akceptuje obrazy i dokumenty
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_SIZE_BYTES },
  fileFilter: (_req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
    const allowed = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_DOC_TYPES];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Dozwolony format: JPG, PNG, WEBP, GIF, PDF, DOC, DOCX, XLS, XLSX'));
    }
  },
});

// Sanitizacja nazw — usuń znaki niedozwolone w ścieżkach Cloudinary
const sanitizeFolderPart = (s: string): string => {
  const result = s.replace(/[^a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ\s\-_]/g, '')
    .replace(/\s+/g, '_')
    .substring(0, 50);
  return result || 'nieznana';
};

// Pomocnik: zbuduj ścieżkę folderu zdjęć na podstawie parametrów (bez DB)
function buildPhotoFolderFromParams(zone: string | null, machineName: string | null): string {
  return `kopia-ur/${sanitizeFolderPart(zone || 'nieznana')}/${sanitizeFolderPart(machineName || 'nieznana')}/foto`;
}

// Pomocnik: zbuduj ścieżkę folderu zdjęć na podstawie danych z DB
// Format: kopia-ur/{hala}/{maszyna}/foto
async function buildPhotoFolderPath(machineId: number): Promise<string> {
  const machine = await prisma.machine.findUnique({
    where: { id: machineId },
    include: {
      line: {
        include: { hall: { select: { name: true } } },
      },
    },
  });

  if (!machine) throw new Error('Maszyna nie znaleziona');

  const hallName = sanitizeFolderPart(machine.line.hall.name);
  const machineName = sanitizeFolderPart(machine.name);

  return `kopia-ur/${hallName}/${machineName}/foto`;
}

// Pomocnik: zbuduj ścieżkę folderu dokumentów na podstawie maszyny
// Format: kopia-ur/{hala}/{linia}/{maszyna}/dtr
async function buildFolderPath(machineId: number, fileType: 'dtr'): Promise<string> {
  const machine = await prisma.machine.findUnique({
    where: { id: machineId },
    include: {
      line: {
        include: { hall: { select: { name: true } } },
      },
    },
  });

  if (!machine) throw new Error('Maszyna nie znaleziona');

  const hallName = sanitizeFolderPart(machine.line.hall.name);
  const lineName = sanitizeFolderPart(machine.line.name);
  const machineName = sanitizeFolderPart(machine.name);

  return `kopia-ur/${hallName}/${lineName}/${machineName}/${fileType}`;
}

// Pomocnik: wyślij buffer na Cloudinary
function uploadBuffer(
  buffer: Buffer,
  folder: string,
  filename: string,
  mimetype: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const isImage = ALLOWED_IMAGE_TYPES.includes(mimetype);
    const resourceType = isImage ? 'image' : 'raw';

    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: `${Date.now()}_${filename.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_\-]/g, '_')}`,
        resource_type: resourceType,
        // Dla obrazów: automatyczna optymalizacja
        ...(isImage && { transformation: [{ quality: 'auto', fetch_format: 'auto' }] }),
      },
      (error: UploadApiErrorResponse | undefined, result: UploadApiResponse | undefined) => {
        if (error) reject(error);
        else resolve(result!.secure_url);
      },
    );
    stream.end(buffer);
  });
}

// ─── POST /api/upload/photo ───────────────────────────────────────────────────
// Przyjmuje: plik (pole "photo") + opcjonalne pola "machineId", "zone", "machineName"
// Folder Cloudinary jest budowany dynamicznie: kopia-ur/{zone}/{machineName}/foto
// Zwraca: { url, source, folder? }
router.post(
  '/photo',
  authenticate,
  requirePermission('canAddPhotos'),
  upload.single('photo'),
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: 'Brak pliku. Użyj pola "photo" w formularzu multipart.' });
      return;
    }

    if (!ALLOWED_IMAGE_TYPES.includes(req.file.mimetype)) {
      res.status(400).json({ error: 'Dozwolone formaty zdjęć: JPG, PNG, WEBP, GIF' });
      return;
    }

    try {
      if (!isCloudinaryConfigured()) {
        // Tryb deweloperski
        res.json({
          url: `https://res.cloudinary.com/demo/image/upload/sample_${Date.now()}.jpg`,
          source: 'placeholder',
          warning: 'Cloudinary nie jest skonfigurowany. Ustaw CLOUDINARY_* w zmiennych środowiskowych.',
        });
        return;
      }

      const machineId = req.body.machineId ? parseInt(req.body.machineId, 10) : null;
      const zone = req.body.zone ? String(req.body.zone) : null;
      const machineNameParam = req.body.machineName ? String(req.body.machineName) : null;

      let folder = 'kopia-ur/nieznana/nieznana/foto';

      if (machineId) {
        try {
          folder = await buildPhotoFolderPath(machineId);
        } catch {
          // Maszyna nie znaleziona w DB – użyj parametrów z żądania jeśli dostępne
          folder = buildPhotoFolderFromParams(zone, machineNameParam);
        }
      } else if (zone || machineNameParam) {
        folder = buildPhotoFolderFromParams(zone, machineNameParam);
      }

      const url = await uploadBuffer(req.file.buffer, folder, req.file.originalname, req.file.mimetype);
      res.json({ url, source: 'cloudinary', folder });
    } catch (err: any) {
      console.error('Cloudinary upload error:', err);
      res.status(502).json({ error: `Błąd uploadu: ${err.message}` });
    }
  },
);

// ─── POST /api/upload/document ────────────────────────────────────────────────
// Przyjmuje: plik (pole "document") + opcjonalne pole "machineId"
// Zwraca: { url, source, folder? }
router.post(
  '/document',
  authenticate,
  requirePermission('canAddDocuments'),
  upload.single('document'),
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: 'Brak pliku. Użyj pola "document" w formularzu multipart.' });
      return;
    }

    if (!ALLOWED_DOC_TYPES.includes(req.file.mimetype)) {
      res.status(400).json({ error: 'Dozwolone formaty dokumentów: PDF, DOC, DOCX, XLS, XLSX' });
      return;
    }

    try {
      if (!isCloudinaryConfigured()) {
        res.json({
          url: `https://res.cloudinary.com/demo/raw/upload/sample_${Date.now()}_${req.file.originalname}`,
          source: 'placeholder',
          warning: 'Cloudinary nie jest skonfigurowany. Ustaw CLOUDINARY_* w zmiennych środowiskowych.',
        });
        return;
      }

      const machineId = req.body.machineId ? parseInt(req.body.machineId, 10) : null;
      let folder = 'kopia-ur/dokumenty';
      if (machineId) {
        try {
          folder = await buildFolderPath(machineId, 'dtr');
        } catch {
          // Jeśli maszyna nie znaleziona, użyj folderu domyślnego
        }
      }

      const url = await uploadBuffer(req.file.buffer, folder, req.file.originalname, req.file.mimetype);
      res.json({ url, source: 'cloudinary', folder });
    } catch (err: any) {
      console.error('Cloudinary upload error:', err);
      res.status(502).json({ error: `Błąd uploadu: ${err.message}` });
    }
  },
);

// Obsługa błędu multer
router.use((err: any, _req: Request, res: Response, _next: any) => {
  if (err instanceof multer.MulterError || err.message) {
    res.status(400).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: 'Błąd serwera' });
});

export default router;
