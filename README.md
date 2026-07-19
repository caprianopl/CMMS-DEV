# CMMS — Maintenance Knowledge Base

**A mobile-first knowledge base for maintenance technicians** – a Hall → Line → Machine → Component hierarchy with technical parameters, documentation, and photos. A technician walks up to a machine, searches for it in the app, and sees its components (motors, inverters, PLCs), their parameters (power, RPM, voltage), and links to manuals and control-cabinet photos.

This is a portfolio/demo build: the data is entirely fictional, seeded automatically on first run so anyone can spin it up and click through it end-to-end.

---

## Live demo

**App:** [cmms-dev-pawel-k.up.railway.app](https://cmms-dev-pawel-k.up.railway.app)

| Field    | Value                     |
| -------- | -------------------------- |
| Email    | `admin@example.com`        |
| Password | `Demo1234!@`               |

All data in the demo is fictional (fake halls, machines, and credentials) — feel free to click around, add/edit things, nothing real is at stake.

---

## Tech stack

| Layer            | Technology                                                        |
| ---------------- | ------------------------------------------------------------------ |
| **Backend**       | Node.js + TypeScript + Express                                    |
| **Database**      | PostgreSQL via Prisma ORM                                         |
| **Auth**          | JWT + bcrypt                                                      |
| **File uploads**  | multer → Cloudinary (photos & documents)                          |
| **Frontend**      | Vanilla HTML/CSS/JS, mobile-first                                 |
| **Deployment**    | Railway (DB + app in one project) or Docker + docker-compose      |

---

## Project structure

```
├── backend/
│   ├── src/
│   │   ├── routes/          # API handlers (halls, machines, components, …)
│   │   ├── middleware/      # JWT auth, permission checks
│   │   ├── lib/             # Audit log, app log
│   │   └── index.ts         # Entry point
│   ├── prisma/
│   │   ├── schema.prisma    # Data model
│   │   ├── migrations/      # Migration history
│   │   └── seed.mjs         # Seed – admin user + fictional demo dataset
│   └── ...
├── frontend/                # Static HTML/CSS/JS
├── Dockerfile                # Multi-stage build
├── docker-compose.yml        # Local environment (app + PostgreSQL)
└── .env                       # Environment variables (DO NOT commit)
```

---

## Data model

```
Hall
└── Line
    └── Machine
        ├── Document[]            – DTR links/files (Cloudinary or URL)
        ├── Photo[]                – photos (Cloudinary)
        ├── MachineDocTypeAssignment[] – global machine docs assigned to this machine
        └── Component (motor, inverter, PLC, valve…)
            ├── Parameter[]        – technical parameters (Power: 22 kW, …)
            ├── Document[]         – local component manual
            ├── Photo[]            – photos (nameplate, general view)
            └── GlobalComponentManualAssignment[] – global manual (Cloudinary)

Credential (Logins & passwords)
└── CredentialAccess[]            – access levels (Technician / Admin / …)

Equipment (Devices – module independent from machines)
├── EquipmentCategory
├── EquipmentTemplate
│   └── EquipmentTemplateParameter[]
└── Equipment[]
```

Parameters live **per `Component` record**. When a component is cloned onto other machines, the `Component` fields, `Parameter[]`, local `Document[]`/`Photo[]`, and global manual assignments are cloned along with it.

---

## Frontend views

| Page          | Path                  | Description                                              |
| ------------- | --------------------- | ---------------------------------------------------------- |
| Login         | `/login.html`         | Login form                                                |
| Machine base  | `/halls.html`         | Hall → Line → Machine hierarchy + search                 |
| Machine card  | `/machine.html?id=X`  | Components, parameters, documents, photos                |
| Admin panel   | `/admin.html`         | Users, permissions, machine docs, manuals, equipment, logs|

---

## Running locally (Docker)

### 1. Copy and fill in the `.env` file

```env
POSTGRES_USER=cmms_user
POSTGRES_PASSWORD=YourSecurePassword123!
JWT_SECRET=MinimumThirtyCharactersLongSecret
JWT_EXPIRES_IN=7d
ALLOWED_EMAIL_DOMAINS=yourcompany.com   # empty = no restriction

# Optional demo admin overrides (defaults to admin@example.com / ChangeMe123!)
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=ChangeMe123!

# Cloudinary – required for photo/document uploads
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=123456789012345
CLOUDINARY_API_SECRET=your-api-secret

MAX_UPLOAD_SIZE_MB=20
PORT=3000
```

### 2. Run

```bash
docker-compose up --build -d
```

The app is available at: **http://localhost:3000**

On first run it automatically:

- creates the tables (`prisma migrate deploy`)
- creates the admin account and seeds a small fictional demo dataset (`prisma db seed`)

Login with the admin credentials from your `.env` (defaults: `admin@example.com` / `ChangeMe123!` if left unset).

---

## Running locally (without Docker)

```bash
cd backend
cp .env.example .env      # fill in DATABASE_URL and the rest
npm install
npm run prisma:generate
npm run prisma:migrate     # creates tables
npm run prisma:seed        # loads demo data
npm run dev                # http://localhost:3000
```

---

## Deployment – Railway

1. [railway.app](https://railway.app) → **New Project → Deploy from GitHub Repo**
2. **Add Service → PostgreSQL** – Railway will set `DATABASE_URL` automatically
3. Add these environment variables to the app service:

   | Variable                | Value                          |
   | ----------------------- | ------------------------------- |
   | `JWT_SECRET`            | random string ≥ 32 characters   |
   | `JWT_EXPIRES_IN`        | `7d`                            |
   | `ADMIN_EMAIL`           | e.g. `admin@example.com`        |
   | `ADMIN_PASSWORD`        | your own demo password          |
   | `ALLOWED_EMAIL_DOMAINS` | e.g. `example.com`              |
   | `CLOUDINARY_CLOUD_NAME` | from the Cloudinary dashboard    |
   | `CLOUDINARY_API_KEY`    | from the Cloudinary dashboard    |
   | `CLOUDINARY_API_SECRET` | from the Cloudinary dashboard    |
   | `MAX_UPLOAD_SIZE_MB`    | `20`                            |

4. **Build Command:**
   ```
   cd backend && npm ci && npm run prisma:generate && npm run build
   ```
5. **Start Command:**
   ```
   cd backend && npx prisma migrate deploy && npx prisma db seed && node dist/index.js
   ```
6. Deploy → done.

---

## Cloudinary setup

1. Create an account at [cloudinary.com](https://cloudinary.com) (the Free plan covers up to ~25 GB)
2. Copy **Cloud Name**, **API Key**, and **API Secret** from the dashboard
3. Paste them into the environment variables

Files are organized automatically following this structure:

```
cmms/{hall}/{line}/{machine}/dtr/    – machine documents
cmms/{hall}/{machine}/foto/          – photos
```

Empty folders are automatically deleted once their last file is removed.

Without Cloudinary configured, the app runs in development mode — uploads return a placeholder URL instead of failing.

---

## API overview

### Public

| Method | Path         | Description                     |
| ------ | ------------ | -------------------------------- |
| `POST` | `/api/login` | Login → JWT                     |
| `GET`  | `/api/me`    | Logged-in user profile          |

### Read (requires token)

| Method | Path                        | Description                                      |
| ------ | --------------------------- | -------------------------------------------------- |
| `GET`  | `/api/halls`                | Tree of halls with lines and machines             |
| `GET`  | `/api/machines`             | List of machines                                  |
| `GET`  | `/api/machines/:id`         | Machine card with components                      |
| `GET`  | `/api/machines/search?q=`   | Search (machines + components + documents)        |
| `GET`  | `/api/components/:id`       | Component details                                 |
| `GET`  | `/api/credentials`          | Logins & passwords (requires `canViewCredentials`)|
| `GET`  | `/api/equipment/categories` | Equipment with templates                          |

### Management (ADMIN or granular permissions)

| Method              | Path                                        | Description                        |
| ------------------- | -------------------------------------------- | ------------------------------------ |
| `POST/PATCH/DELETE` | `/api/halls`                                 | Hall CRUD                          |
| `POST/PATCH/DELETE` | `/api/halls/:hallId/lines/:lineId`           | Line CRUD                          |
| `POST/PATCH/DELETE` | `/api/machines`                              | Machine CRUD                       |
| `PATCH`             | `/api/machines/bulk-move`                    | Move multiple machines             |
| `POST`              | `/api/machines/bulk-delete`                  | Delete multiple machines           |
| `POST`              | `/api/machines/:id/docs`                     | Add document to machine            |
| `POST`              | `/api/machines/:id/pics`                     | Add photo to machine               |
| `POST`              | `/api/machines/:id/components`               | Add component                      |
| `PATCH/DELETE`      | `/api/components/:id`                        | Edit / delete component            |
| `POST`              | `/api/components/:id/params`                 | Add parameter                      |
| `POST`              | `/api/components/:id/clone-to-machines`      | Clone component to multiple machines |
| `POST/PATCH/DELETE` | `/api/machine-document-types`                | Global machine document types      |
| `POST`              | `/api/machine-document-types/:id/assign`     | Assign global doc type to machines |
| `POST/PATCH/DELETE` | `/api/global-component-manuals`              | Global component manuals           |
| `POST`              | `/api/global-component-manuals/:id/assign`   | Assign manual to components        |
| `POST/PATCH/DELETE` | `/api/credentials`                           | Logins & passwords CRUD            |
| `POST/PATCH/DELETE` | `/api/equipment`                              | Equipment CRUD                     |
| `POST/PATCH/DELETE` | `/api/equipment/categories`                   | Equipment category CRUD            |
| `POST/PATCH/DELETE` | `/api/equipment/templates`                    | Equipment template CRUD            |

### Upload

| Method | Path                    | Description                              |
| ------ | ----------------------- | ------------------------------------------ |
| `POST` | `/api/upload/photo`     | Upload photo → Cloudinary, returns URL   |
| `POST` | `/api/upload/document`  | Upload document → Cloudinary, returns URL|

### Logs and metrics (ADMIN)

| Method       | Path           | Description                                       |
| ------------ | -------------- | ---------------------------------------------------|
| `GET/DELETE` | `/api/logs`    | User activity log                                 |
| `GET/DELETE` | `/api/applogs` | Application/technical logs                        |
| `POST`       | `/api/metrics` | Frontend events (lightbox, search, …)             |

---

## User permissions

Every user has the role `USER` or `ADMIN`. Admins have full access. `USER` accounts can have granular permissions set by an admin:

| Key                   | Description                          |
| ---------------------- | -------------------------------------- |
| `canAddPhotos`        | Add photos                            |
| `canAddDocuments`     | Add documents / DTR                   |
| `canAddComponents`    | Add components and parameters         |
| `canEditMachines`     | Edit machine data                     |
| `canAddMachines`      | Add new machines                      |
| `canViewCredentials`  | Access the logins & passwords module  |
| `canManageEquipment`  | Manage equipment                      |

---

## Environment variables – full list

| Variable                | Required | Description                                              |
| ----------------------- | -------- | ----------------------------------------------------------|
| `DATABASE_URL`          | ✅       | PostgreSQL connection string                              |
| `JWT_SECRET`            | ✅       | JWT secret (min. 32 characters)                            |
| `JWT_EXPIRES_IN`        | –        | Token lifetime (default `7d`)                              |
| `ALLOWED_EMAIL_DOMAINS` | –        | Allowed email domains (CSV); empty = no restriction        |
| `PORT`                  | –        | Server port (default `8080`)                                |
| `MAX_UPLOAD_SIZE_MB`    | –        | Max file size in MB (default `20`)                          |
| `CLOUDINARY_CLOUD_NAME` | –        | Required for file uploads                                  |
| `CLOUDINARY_API_KEY`    | –        | Required for file uploads                                  |
| `CLOUDINARY_API_SECRET` | –        | Required for file uploads                                  |
| `ADMIN_EMAIL`           | –        | Admin email created by the seed (default: `admin@example.com`) |
| `ADMIN_PASSWORD`        | –        | Admin password created by the seed (default: `ChangeMe123!`) |

---

## Demo data

`backend/prisma/seed.mjs` seeds a small, entirely fictional dataset on first run (2 halls, 4 lines, 6 machines with components/parameters, a demo credentials entry, and a demo equipment category) — no real company data is included anywhere in this repository.
