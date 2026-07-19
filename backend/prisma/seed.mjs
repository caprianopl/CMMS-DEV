import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const prisma = new PrismaClient();

async function main() {
  // Admin user
  const adminEmail = process.env.ADMIN_EMAIL || 'pawel.kaprian@espersen.com';
  const adminPassword = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'Ani3lk@165948', 10);
  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      password: adminPassword,
      name: 'Administrator',
      role: 'ADMIN',
    },
  });
  console.log('✅ Admin:', admin.email);

  // Skip import if data already exists
  const existingHalls = await prisma.hall.count();
  if (existingHalls > 0) {
    console.log(`ℹ️  Baza zawiera już ${existingHalls} hal(e) – pomijam import danych.`);
    return;
  }

  // Load database.json from project root (2 levels up)
  const dbPath = path.join(__dirname, '..', 'database.json');
  if (!fs.existsSync(dbPath)) {
    console.error('❌ Nie znaleziono pliku database.json w katalogu głównym projektu!');
    process.exit(1);
  }

  const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  console.log(
    `📂 Wczytano database.json: ${db.halls?.length ?? 0} hal, ${db.lines?.length ?? 0} linii, ${db.machines?.length ?? 0} maszyn`,
  );

  const hallMap = new Map(); // oldHallId -> new Hall.id
  const lineMap = new Map(); // oldLineId -> new Line.id

  console.log('🏭 Importuję hale...');
  for (const h of db.halls ?? []) {
    const hallName = h.label ? `${h.name} – ${h.label}` : h.name;
    const hall = await prisma.hall.create({
      data: {
        name: hallName,
        description: h.type !== 'unassigned' ? h.type : null,
      },
    });
    hallMap.set(h.id, hall.id);
  }
  console.log(`   ✓ ${(db.halls ?? []).length} hal zaimportowanych`);

  console.log('📋 Importuję linie...');
  for (const l of db.lines ?? []) {
    const hallId = hallMap.get(l.hall_id);
    if (!hallId) {
      console.warn(`   ⚠ Linia ${l.id} – nieznana hala ${l.hall_id}, pomijam`);
      continue;
    }
    const lineName = l.nr ? `${l.name} (${l.nr})` : l.name;
    const line = await prisma.line.create({
      data: { name: lineName, description: l.description || null, hallId },
    });
    lineMap.set(l.id, line.id);
  }
  console.log(`   ✓ ${(db.lines ?? []).length} linii zaimportowanych`);

  const dtrByMachine = new Map();
  for (const d of db.dtr ?? []) {
    const list = dtrByMachine.get(d.machine_id) ?? [];
    list.push(d);
    dtrByMachine.set(d.machine_id, list);
  }

  const compByMachine = new Map();
  for (const c of db.components ?? []) {
    const list = compByMachine.get(c.machine_id) ?? [];
    list.push(c);
    compByMachine.set(c.machine_id, list);
  }

  console.log('🔧 Importuję maszyny...');
  const defaultLineMap = new Map(); // newHallId -> defaultLine.id
  let machineCount = 0;

  for (const m of db.machines ?? []) {
    const newHallId = hallMap.get(m.hall_id);
    if (!newHallId) {
      console.warn(`   ⚠ Maszyna ${m.name} – nieznana hala ${m.hall_id}, pomijam`);
      continue;
    }

    let lineId;
    if (m.line_id && lineMap.has(m.line_id)) {
      lineId = lineMap.get(m.line_id);
    } else {
      if (!defaultLineMap.has(newHallId)) {
        const defaultLine = await prisma.line.create({
          data: { name: 'Bez linii', hallId: newHallId },
        });
        defaultLineMap.set(newHallId, defaultLine.id);
      }
      lineId = defaultLineMap.get(newHallId);
    }

    const serialNumber = (m.nr && m.nr !== m.id) ? m.nr : m.nr || null;

    await prisma.machine.create({
      data: {
        name: m.name,
        serialNumber: serialNumber || null,
        manufacturer: m.manufacturer || null,
        model: m.model || null,
        yearOfManuf: m.year || null,
        description: m.description || null,
        lineId,
        documents: {
          create: (dtrByMachine.get(m.id) ?? []).map(d => ({
            name: d.title,
            url: d.file_url,
            description: d.description || null,
          })),
        },
        components: {
          create: (compByMachine.get(m.id) ?? []).map(c => ({
            name: c.name,
            description: c.description || (c.quantity ? `Ilość: ${c.quantity} szt.` : null),
            notes: c.part_number ? `Nr katalogowy: ${c.part_number}` : null,
          })),
        },
      },
    });
    machineCount++;
  }

  console.log(`   ✓ ${machineCount} maszyn zaimportowanych`);
  console.log(`\n🎉 Import ukończony!`);
  console.log(`   Hale:    ${hallMap.size}`);
  console.log(`   Linie:   ${lineMap.size} + ${hallMap.size} domyślnych`);
  console.log(`   Maszyny: ${machineCount}`);
}

main()
  .catch(e => { console.error('❌ Błąd seeda:', e); process.exit(1); })
  .finally(() => prisma.$disconnect());
