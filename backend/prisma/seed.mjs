import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  // Admin user
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@example.com';
  const usingDefaultCreds = !process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD;
  const adminPassword = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'ChangeMe123!', 10);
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
  if (usingDefaultCreds) {
    console.warn('⚠️  Using default demo admin credentials — set ADMIN_EMAIL / ADMIN_PASSWORD env vars for any real deployment.');
  }

  // Skip demo data if data already exists
  const existingHalls = await prisma.hall.count();
  if (existingHalls > 0) {
    console.log(`ℹ️  Database already has ${existingHalls} hall(s) — skipping demo data seed.`);
    return;
  }

  console.log('🏭 Seeding demo data...');

  const hall1 = await prisma.hall.create({ data: { name: 'Hall 1 – Production', description: 'Main production hall' } });
  const hall2 = await prisma.hall.create({ data: { name: 'Hall 2 – Packaging', description: 'Packaging and dispatch' } });

  const line1 = await prisma.line.create({ data: { name: 'Line A', hallId: hall1.id } });
  const line2 = await prisma.line.create({ data: { name: 'Line B', hallId: hall1.id } });
  const line3 = await prisma.line.create({ data: { name: 'Packaging Line 1', hallId: hall2.id } });
  const line4 = await prisma.line.create({ data: { name: 'Packaging Line 2', hallId: hall2.id } });

  const machines = [
    {
      line: line1,
      name: 'Conveyor Belt CB-100',
      manufacturer: 'NordTech',
      model: 'CB-100',
      yearOfManuf: 2019,
      description: 'Main feed conveyor for Line A',
      components: [
        { name: 'Drive Motor', category: 'MOTOR', manufacturer: 'SEW-Eurodrive', model: 'DRN132', parameters: [
          { name: 'Power', value: '7.5', unit: 'kW' },
          { name: 'RPM', value: '1450', unit: 'rpm' },
          { name: 'Voltage', value: '400', unit: 'V' },
        ] },
        { name: 'Frequency Inverter', category: 'INVERTER', manufacturer: 'Danfoss', model: 'VLT 2800', parameters: [
          { name: 'Power', value: '7.5', unit: 'kW' },
          { name: 'Input Voltage', value: '400', unit: 'V' },
        ] },
      ],
    },
    {
      line: line1,
      name: 'Robotic Palletizer RP-200',
      manufacturer: 'PalTech',
      model: 'RP-200',
      yearOfManuf: 2021,
      description: 'End-of-line palletizing robot',
      components: [
        { name: 'PLC Controller', category: 'PLC', manufacturer: 'Siemens', model: 'S7-1200', parameters: [
          { name: 'CPU', value: 'CPU 1214C', unit: null },
          { name: 'Voltage', value: '24', unit: 'V DC' },
        ] },
      ],
    },
    {
      line: line2,
      name: 'Industrial Mixer IM-50',
      manufacturer: 'MixWorks',
      model: 'IM-50',
      yearOfManuf: 2018,
      description: 'High-capacity dough mixer',
      components: [
        { name: 'Main Motor', category: 'MOTOR', manufacturer: 'ABB', model: 'M3BP 160', parameters: [
          { name: 'Power', value: '15', unit: 'kW' },
          { name: 'RPM', value: '960', unit: 'rpm' },
        ] },
      ],
    },
    {
      line: line2,
      name: 'Dough Sheeter DS-30',
      manufacturer: 'BakeLine',
      model: 'DS-30',
      yearOfManuf: 2020,
      description: 'Continuous dough sheeting line',
      components: [
        { name: 'Servo Drive', category: 'INVERTER', manufacturer: 'Danfoss', model: 'VLT AutomationDrive', parameters: [
          { name: 'Power', value: '5.5', unit: 'kW' },
        ] },
      ],
    },
    {
      line: line3,
      name: 'Wrapping Machine WM-400',
      manufacturer: 'PackTech',
      model: 'WM-400',
      yearOfManuf: 2022,
      description: 'Flow-wrap packaging machine',
      components: [
        { name: 'PLC Controller', category: 'PLC', manufacturer: 'Allen-Bradley', model: 'CompactLogix 5380', parameters: [
          { name: 'Voltage', value: '24', unit: 'V DC' },
        ] },
      ],
    },
    {
      line: line4,
      name: 'Vacuum Sealer VS-10',
      manufacturer: 'SealPro',
      model: 'VS-10',
      yearOfManuf: 2017,
      description: 'Vacuum sealing unit for packaged goods',
      components: [
        { name: 'Vacuum Pump Motor', category: 'MOTOR', manufacturer: 'WEG', model: 'W22', parameters: [
          { name: 'Power', value: '2.2', unit: 'kW' },
          { name: 'RPM', value: '2900', unit: 'rpm' },
        ] },
      ],
    },
  ];

  let machineCount = 0;
  for (const m of machines) {
    await prisma.machine.create({
      data: {
        name: m.name,
        manufacturer: m.manufacturer,
        model: m.model,
        yearOfManuf: m.yearOfManuf,
        description: m.description,
        lineId: m.line.id,
        components: {
          create: m.components.map(c => ({
            name: c.name,
            category: c.category,
            manufacturer: c.manufacturer,
            model: c.model,
            parameters: {
              create: c.parameters.map((p, i) => ({ name: p.name, value: p.value, unit: p.unit, sortOrder: i })),
            },
          })),
        },
      },
    });
    machineCount++;
  }
  console.log(`   ✓ ${machineCount} demo machines created`);

  // Demo credentials module entry
  await prisma.credential.create({
    data: {
      name: 'PLC panel — Line A',
      objectType: 'PLC',
      notes: 'Demo entry — fake credentials for showcase purposes only',
      hallIds: [hall1.id],
      lineIds: [line1.id],
      hallId: hall1.id,
      lineId: line1.id,
      accesses: {
        create: [
          { accessLevel: 'Technician', login: 'tech', password: 'demo-tech-pass' },
          { accessLevel: 'Admin', login: 'admin', password: 'demo-admin-pass' },
        ],
      },
    },
  });
  console.log('   ✓ 1 demo credential entry created');

  // Demo equipment module
  const category = await prisma.equipmentCategory.create({
    data: { name: 'Fire Extinguishers', description: 'Portable fire safety equipment', icon: '🧯' },
  });
  const template = await prisma.equipmentTemplate.create({
    data: {
      name: 'Powder Extinguisher 6kg',
      categoryId: category.id,
      parameters: {
        create: [
          { paramKey: 'capacity', name: 'Capacity', unit: 'kg', type: 'text', sortOrder: 0 },
          { paramKey: 'nextInspection', name: 'Next inspection', unit: null, type: 'text', sortOrder: 1 },
        ],
      },
    },
  });
  await prisma.equipment.create({
    data: {
      categoryId: category.id,
      templateId: template.id,
      name: 'Extinguisher #1',
      location: 'Hall 1 – near main entrance',
      parameters: { capacity: '6', nextInspection: '2026-12-01' },
    },
  });
  console.log('   ✓ 1 demo equipment category/template/item created');

  console.log('\n🎉 Demo data seeded!');
  console.log(`   Halls:    2`);
  console.log(`   Lines:    4`);
  console.log(`   Machines: ${machineCount}`);
}

main()
  .catch(e => { console.error('❌ Seed error:', e); process.exit(1); })
  .finally(() => prisma.$disconnect());
