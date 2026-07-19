# Kopia Utrzymania Ruchu

**Mobilna baza wiedzy dla technika UR** – hierarchia Hala → Linia → Maszyna → Podzespół z parametrami technicznymi, dokumentacją i zdjęciami. Technik podchodzi do maszyny, wyszukuje ją w aplikacji i widzi podzespoły (silniki, falowniki, PLC), ich parametry (moc, obroty, napięcie) oraz linki do manuali i zdjęć z szafy sterowniczej.

---

## Stos technologiczny

| Warstwa           | Technologia                                                       |
| ----------------- | ----------------------------------------------------------------- |
| **Backend**       | Node.js + TypeScript + Express                                    |
| **Baza danych**   | PostgreSQL via Prisma ORM                                         |
| **Autoryzacja**   | JWT + bcrypt                                                      |
| **Upload plików** | multer → Cloudinary (zdjęcia i dokumenty)                         |
| **Frontend**      | Vanilla HTML/CSS/JS, mobile-first                                 |
| **Deployment**    | Railway (DB + app w jednym projekcie) lub Docker + docker-compose |

---

## Struktura projektu

```
├── backend/
│   ├── src/
│   │   ├── routes/          # Handlery API (halls, machines, components, …)
│   │   ├── middleware/       # Autoryzacja JWT, sprawdzanie uprawnień
│   │   ├── lib/             # Audit log, app log
│   │   └── index.ts         # Entry point
│   ├── prisma/
│   │   ├── schema.prisma    # Model danych
│   │   ├── migrations/      # Historia migracji
│   │   └── seed.mjs         # Seed – admin + import z database.json
│   ├── scripts/             # Narzędzia ops (fix utknięte migracje)
│   └── database.json        # Dane źródłowe do pierwszego seeda
├── frontend/                # Statyczne pliki HTML/CSS/JS
├── Dockerfile               # Multi-stage build
├── docker-compose.yml       # Lokalne środowisko (app + PostgreSQL)
└── .env                     # Zmienne środowiskowe (NIE commitować)
```

---

## Model danych

```
Hall (Hala)
└── Line (Linia)
    └── Machine (Maszyna)
        ├── Document[]            – linki/pliki DTR (Cloudinary lub URL)
        ├── Photo[]               – zdjęcia (Cloudinary)
        ├── MachineDocTypeAssignment[] – globalne DTR przypisane do maszyny
        └── Component (Podzespół: silnik, falownik, PLC, zawór…)
            ├── Parameter[]       – parametry techniczne (Moc: 22 kW, …)
            ├── Document[]        – lokalny manual podzespołu
            ├── Photo[]           – zdjęcia (tabliczka znam., widok ogólny)
            └── GlobalComponentManualAssignment[] – globalny manual (Cloudinary)

Credential (Loginy i hasła)
└── CredentialAccess[]            – poziomy dostępu (Technik / Admin / …)

Equipment (Urządzenia – moduł niezależny od maszyn)
├── EquipmentCategory
├── EquipmentTemplate
│   └── EquipmentTemplateParameter[]
└── Equipment[]
```

Parametry są **per rekord `Component`**. Przy kopiowaniu podzespołu na inne maszyny klonowane są: pola `Component`, `Parameter[]`, lokalne `Document[]`, `Photo[]` i przypisania globalnych manuali.

---

## Widoki frontendu

| Strona        | Ścieżka              | Opis                                                     |
| ------------- | -------------------- | -------------------------------------------------------- |
| Logowanie     | `/login.html`        | Formularz logowania                                      |
| Baza maszyn   | `/halls.html`        | Hierarchia Hala → Linia → Maszyna + wyszukiwarka         |
| Karta maszyny | `/machine.html?id=X` | Podzespoły, parametry, dokumenty, zdjęcia                |
| Panel admina  | `/admin.html`        | Użytkownicy, uprawnienia, DTR, manuale, urządzenia, logi |

---

## Uruchomienie lokalne (Docker)

### 1. Skopiuj i uzupełnij plik `.env`

```env
POSTGRES_USER=kur_user
POSTGRES_PASSWORD=TwojeBezpieczneHaslo123!
JWT_SECRET=MinimumTrzydziesciZnakowTajnySekreet
JWT_EXPIRES_IN=7d
ALLOWED_EMAIL_DOMAINS=twojafirma.com   # puste = bez ograniczeń

# Cloudinary – wymagane do uploadu zdjęć i dokumentów
CLOUDINARY_CLOUD_NAME=twoj-cloud-name
CLOUDINARY_API_KEY=123456789012345
CLOUDINARY_API_SECRET=twoj-api-secret

MAX_UPLOAD_SIZE_MB=20
PORT=3000
```

### 2. Uruchom

```bash
docker-compose up --build -d
```

Aplikacja dostępna pod: **http://localhost:3000**

Pierwsze uruchomienie automatycznie:

- tworzy tabele (`prisma migrate deploy`)
- ładuje dane z `database.json` i tworzy konto admina (`prisma db seed`)


---

## Uruchomienie lokalne (bez Docker)

```bash
cd backend
cp .env.example .env      # uzupełnij DATABASE_URL i resztę
npm install
npm run prisma:generate
npm run prisma:migrate     # tworzy tabele
npm run prisma:seed        # ładuje dane
npm run dev                # http://localhost:3000
```

---

## Deployment – Railway

1. [railway.app](https://railway.app) → **New Project → Deploy from GitHub Repo**
2. **Add Service → PostgreSQL** – Railway automatycznie ustawi `DATABASE_URL`
3. W zmiennych środowiskowych serwisu aplikacji dodaj:

   | Zmienna                 | Wartość                  |
   | ----------------------- | ------------------------ |
   | `JWT_SECRET`            | losowy string ≥ 32 znaki |
   | `JWT_EXPIRES_IN`        | `7d`                     |
   | `ALLOWED_EMAIL_DOMAINS` | np. `twojafirma.com`     |
   | `CLOUDINARY_CLOUD_NAME` | z panelu Cloudinary      |
   | `CLOUDINARY_API_KEY`    | z panelu Cloudinary      |
   | `CLOUDINARY_API_SECRET` | z panelu Cloudinary      |
   | `MAX_UPLOAD_SIZE_MB`    | `20`                     |

4. **Build Command:**
   ```
   cd backend && npm ci && npm run prisma:generate && npm run build
   ```
5. **Start Command:**
   ```
   cd backend && npx prisma migrate deploy && npx prisma db seed && node dist/index.js
   ```
6. Deploy → gotowe.

---

## Konfiguracja Cloudinary

1. Załóż konto na [cloudinary.com](https://cloudinary.com) (plan Free wystarczy do ~25 GB)
2. W dashboardzie skopiuj **Cloud Name**, **API Key** i **API Secret**
3. Wklej do zmiennych środowiskowych

Pliki są organizowane automatycznie wg struktury:

```
kopia-ur/{hala}/{linia}/{maszyna}/dtr/    – dokumenty maszyny
kopia-ur/{hala}/{maszyna}/foto/           – zdjęcia
```

Puste foldery są usuwane automatycznie po skasowaniu pliku.

Bez konfiguracji Cloudinary aplikacja działa w trybie deweloperskim – upload zwraca placeholder URL.

---

## API – przegląd endpointów

### Publiczne

| Metoda | Ścieżka      | Opis                            |
| ------ | ------------ | ------------------------------- |
| `POST` | `/api/login` | Logowanie → JWT                 |
| `GET`  | `/api/me`    | Profil zalogowanego użytkownika |

### Odczyt (wymaga tokena)

| Metoda | Ścieżka                     | Opis                                            |
| ------ | --------------------------- | ----------------------------------------------- |
| `GET`  | `/api/halls`                | Drzewo hal z liniami i maszynami                |
| `GET`  | `/api/machines`             | Lista maszyn                                    |
| `GET`  | `/api/machines/:id`         | Karta maszyny z podzespołami                    |
| `GET`  | `/api/machines/search?q=`   | Wyszukiwanie (maszyny + podzespoły + dokumenty) |
| `GET`  | `/api/components/:id`       | Szczegóły podzespołu                            |
| `GET`  | `/api/credentials`          | Loginy i hasła (wymaga `canViewCredentials`)    |
| `GET`  | `/api/equipment/categories` | Urządzenia ze szablonami                        |

### Zarządzanie (ADMIN lub granularne uprawnienia)

| Metoda              | Ścieżka                                    | Opis                             |
| ------------------- | ------------------------------------------ | -------------------------------- |
| `POST/PATCH/DELETE` | `/api/halls`                               | CRUD hal                         |
| `POST/PATCH/DELETE` | `/api/halls/:hallId/lines/:lineId`         | CRUD linii                       |
| `POST/PATCH/DELETE` | `/api/machines`                            | CRUD maszyn                      |
| `PATCH`             | `/api/machines/bulk-move`                  | Przeniesienie wielu maszyn       |
| `POST`              | `/api/machines/bulk-delete`                | Usunięcie wielu maszyn           |
| `POST`              | `/api/machines/:id/docs`                   | Dodaj dokument do maszyny        |
| `POST`              | `/api/machines/:id/pics`                   | Dodaj zdjęcie do maszyny         |
| `POST`              | `/api/machines/:id/components`             | Dodaj podzespół                  |
| `PATCH/DELETE`      | `/api/components/:id`                      | Edytuj / usuń podzespół          |
| `POST`              | `/api/components/:id/params`               | Dodaj parametr                   |
| `POST`              | `/api/components/:id/clone-to-machines`    | Kopiuj podzespół na wiele maszyn |
| `POST/PATCH/DELETE` | `/api/machine-document-types`              | Globalne DTR maszyn              |
| `POST`              | `/api/machine-document-types/:id/assign`   | Przypisz globalny DTR do maszyn  |
| `POST/PATCH/DELETE` | `/api/global-component-manuals`            | Globalne manuale podzespołów     |
| `POST`              | `/api/global-component-manuals/:id/assign` | Przypisz manual do podzespołów   |
| `POST/PATCH/DELETE` | `/api/credentials`                         | CRUD loginów i haseł             |
| `POST/PATCH/DELETE` | `/api/equipment`                           | CRUD urządzeń                    |
| `POST/PATCH/DELETE` | `/api/equipment/categories`                | CRUD kategorii urządzeń          |
| `POST/PATCH/DELETE` | `/api/equipment/templates`                 | CRUD szablonów urządzeń          |

### Upload

| Metoda | Ścieżka                | Opis                                    |
| ------ | ---------------------- | --------------------------------------- |
| `POST` | `/api/upload/photo`    | Wgraj zdjęcie → Cloudinary, zwraca URL  |
| `POST` | `/api/upload/document` | Wgraj dokument → Cloudinary, zwraca URL |

### Logi i metryki (ADMIN)

| Metoda       | Ścieżka        | Opis                                              |
| ------------ | -------------- | ------------------------------------------------- |
| `GET/DELETE` | `/api/logs`    | Dziennik zdarzeń użytkowników                     |
| `GET/DELETE` | `/api/applogs` | Logi techniczne aplikacji                         |
| `POST`       | `/api/metrics` | Zdarzenia z frontendu (lightbox, wyszukiwanie, …) |

---

## Uprawnienia użytkowników

Każdy użytkownik ma rolę `USER` lub `ADMIN`. Admini mają pełen dostęp. Użytkownicy `USER` mogą mieć granularne uprawnienia ustawiane przez admina:

| Klucz                | Opis                               |
| -------------------- | ---------------------------------- |
| `canAddPhotos`       | Dodawanie zdjęć                    |
| `canAddDocuments`    | Dodawanie dokumentów / DTR         |
| `canAddComponents`   | Dodawanie podzespołów i parametrów |
| `canEditMachines`    | Edycja danych maszyn               |
| `canAddMachines`     | Dodawanie nowych maszyn            |
| `canViewCredentials` | Dostęp do modułu Loginy i Hasła    |
| `canManageEquipment` | Zarządzanie urządzeniami           |

---

## Zmienne środowiskowe – pełna lista

| Zmienna                 | Wymagana | Opis                                                    |
| ----------------------- | -------- | ------------------------------------------------------- |
| `DATABASE_URL`          | ✅       | PostgreSQL connection string                            |
| `JWT_SECRET`            | ✅       | Sekret JWT (min. 32 znaki)                              |
| `JWT_EXPIRES_IN`        | –        | Czas ważności tokena (domyślnie `7d`)                   |
| `ALLOWED_EMAIL_DOMAINS` | –        | Dozwolone domeny e-mail (CSV); puste = bez ograniczeń   |
| `PORT`                  | –        | Port serwera (domyślnie `8080`)                         |
| `MAX_UPLOAD_SIZE_MB`    | –        | Maks. rozmiar pliku w MB (domyślnie `20`)               |
| `CLOUDINARY_CLOUD_NAME` | –        | Wymagane do uploadu plików                              |
| `CLOUDINARY_API_KEY`    | –        | Wymagane do uploadu plików                              |
| `CLOUDINARY_API_SECRET` | –        | Wymagane do uploadu plików                              |
| `ADMIN_EMAIL`           | –        | E-mail admina tworzony przez seed (domyślnie hardcoded) |
| `ADMIN_PASSWORD`        | –        | Hasło admina tworzone przez seed (domyślnie hardcoded)  |

---

## Szybki push na GitHub

````bash
git add .
git commit -m "Update"
git push
<!-- ``` -->
````
