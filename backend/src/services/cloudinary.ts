import { v2 as cloudinary } from 'cloudinary';

// Konfiguracja Cloudinary na podstawie zmiennych środowiskowych z pliku .env
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Sprawdza, czy wszystkie wymagane zmienne środowiskowe Cloudinary są ustawione
export function isCloudinaryConfigured(): boolean {
  return !!(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
}

// Eksport skonfigurowanej instancji Cloudinary
export default cloudinary;
