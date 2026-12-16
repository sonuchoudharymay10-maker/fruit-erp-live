import { PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { env } from '../src/env';
import { addDays, businessToday, d, round3, startOfMonth } from '../src/utils';
import { addCustomerLedger, addSupplierLedger } from '../src/services/ledger';
import { nextNoWithFormat, getSettings } from '../src/services/settings';
import { createPurchase } from '../src/services/purchases';
import { createSale } from '../src/services/sales';
import { createSaleReturn } from '../src/services/salesReturns';
import { createCustomerPayment } from '../src/services/customerPayments';
import { createSupplierPayment } from '../src/services/supplierPayments';
import { createExpense, createWastage } from '../src/services/stockOps';
import { getStockSummary } from '../src/services/accounting';
import { getSaleDetail } from '../src/services/saleCommon';

const prisma = new PrismaClient();
const R = (rupees: number) => Math.round(rupees * 100);

let rngState = 987654321;
function rnd(): number {
  rngState = (1103515245 * rngState + 12345) & 0x7fffffff;
  return rngState / 0x7fffffff;
}
function randInt(min: number, max: number): number {
  return Math.floor(rnd() * (max - min + 1)) + min;
}
function pick<T>(items: T[]): T {
  return items[Math.floor(rnd() * items.length)];
}
function shuffle<T>(items: T[]): T[] {
  return [...items].sort(() => rnd() - 0.5);
}

type U = 'KG' | 'PETI' | 'BOX' | 'PIECE';
interface SeedProduct {
  fruitName: string;
  variety: string;
  category: string;
  purchaseUnit: U;
  sellingUnit: U;
  defaultPurchaseRate: number;
  defaultSellingRate: number;
  minStockKg: number;
  rates: { unit: U; rate: number }[];
  conv: { unit: U; kgPerUnit: number }[];
}

const PRODUCTS: SeedProduct[] = [
  { fruitName: 'Alphonso Mango', variety: 'Ratnagiri', category: 'Mango', purchaseUnit: 'PETI', sellingUnit: 'PETI', defaultPurchaseRate: R(1450), defaultSellingRate: R(1900), minStockKg: 25, rates: [{ unit: 'PETI', rate: R(1900) }, { unit: 'KG', rate: R(200) }], conv: [{ unit: 'PETI', kgPerUnit: 10 }] },
  { fruitName: 'Kesar Mango', variety: 'Gir', category: 'Mango', purchaseUnit: 'PETI', sellingUnit: 'PETI', defaultPurchaseRate: R(1050), defaultSellingRate: R(1400), minStockKg: 25, rates: [{ unit: 'PETI', rate: R(1400) }, { unit: 'KG', rate: R(150) }], conv: [{ unit: 'PETI', kgPerUnit: 10 }] },
  { fruitName: 'Banana', variety: 'Robusta', category: 'Banana', purchaseUnit: 'BOX', sellingUnit: 'BOX', defaultPurchaseRate: R(330), defaultSellingRate: R(480), minStockKg: 30, rates: [{ unit: 'BOX', rate: R(480) }, { unit: 'KG', rate: R(42) }], conv: [{ unit: 'BOX', kgPerUnit: 12 }] },
  { fruitName: 'Pomegranate', variety: 'Bhagwa', category: 'Pomegranate', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(82), defaultSellingRate: R(115), minStockKg: 40, rates: [{ unit: 'KG', rate: R(115) }], conv: [] },
  { fruitName: 'Apple', variety: 'Shimla', category: 'Apple', purchaseUnit: 'BOX', sellingUnit: 'BOX', defaultPurchaseRate: R(1450), defaultSellingRate: R(1950), minStockKg: 30, rates: [{ unit: 'BOX', rate: R(1950) }, { unit: 'KG', rate: R(180) }], conv: [{ unit: 'BOX', kgPerUnit: 18 }] },
  { fruitName: 'Grapes', variety: 'Thompson Seedless', category: 'Grapes', purchaseUnit: 'BOX', sellingUnit: 'BOX', defaultPurchaseRate: R(480), defaultSellingRate: R(680), minStockKg: 20, rates: [{ unit: 'BOX', rate: R(680) }, { unit: 'KG', rate: R(120) }], conv: [{ unit: 'BOX', kgPerUnit: 5 }] },
  { fruitName: 'Sweet Lime', variety: 'Mosambi', category: 'Citrus', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(32), defaultSellingRate: R(48), minStockKg: 35, rates: [{ unit: 'KG', rate: R(48) }], conv: [] },
  { fruitName: 'Papaya', variety: 'Red Lady', category: 'Papaya', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(22), defaultSellingRate: R(34), minStockKg: 25, rates: [{ unit: 'KG', rate: R(34) }], conv: [] },
  { fruitName: 'Watermelon', variety: 'Kiran', category: 'Melon', purchaseUnit: 'PIECE', sellingUnit: 'PIECE', defaultPurchaseRate: R(45), defaultSellingRate: R(80), minStockKg: 40, rates: [{ unit: 'PIECE', rate: R(80) }], conv: [{ unit: 'PIECE', kgPerUnit: 4 }] },
  { fruitName: 'Pineapple', variety: 'Queen', category: 'Pineapple', purchaseUnit: 'PIECE', sellingUnit: 'PIECE', defaultPurchaseRate: R(38), defaultSellingRate: R(65), minStockKg: 15, rates: [{ unit: 'PIECE', rate: R(65) }], conv: [{ unit: 'PIECE', kgPerUnit: 1.5 }] },
  { fruitName: 'Orange', variety: 'Nagpur', category: 'Citrus', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(48), defaultSellingRate: R(72), minStockKg: 30, rates: [{ unit: 'KG', rate: R(72) }], conv: [] },
  { fruitName: 'Guava', variety: 'Sardar', category: 'Guava', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(32), defaultSellingRate: R(52), minStockKg: 20, rates: [{ unit: 'KG', rate: R(52) }], conv: [] },
  { fruitName: 'Muskmelon', variety: 'Kharbooja', category: 'Melon', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(22), defaultSellingRate: R(38), minStockKg: 20, rates: [{ unit: 'KG', rate: R(38) }], conv: [] },
  { fruitName: 'Custard Apple', variety: 'Balangar', category: 'Custard Apple', purchaseUnit: 'KG', sellingUnit: 'KG', defaultPurchaseRate: R(70), defaultSellingRate: R(105), minStockKg: 15, rates: [{ unit: 'KG', rate: R(105) }], conv: [] },
];

const PRODUCT_SUPPLIER: Record<string, string> = {
  'Alphonso Mango': 'Ratnagiri Alphonso Co.',
  'Kesar Mango': 'Nashik Farms Produce',
  Banana: 'Junagadh Banana Cooperative',
  Pomegranate: 'Solapur Pomegranate Growers',
  Apple: 'Kashmir Apple Traders',
  Grapes: 'Nashik Farms Produce',
  'Sweet Lime': 'Local Mixed Fruit Suppliers',
  Papaya: 'Local Mixed Fruit Suppliers',
  Watermelon: 'Local Mixed Fruit Suppliers',
  Pineapple: 'Local Mixed Fruit Suppliers',
  Orange: 'Nashik Farms Produce',
  Guava: 'Local Mixed Fruit Suppliers',
  Muskmelon: 'Local Mixed Fruit Suppliers',
  'Custard Apple': 'Local Mixed Fruit Suppliers',
};

async function main() {
  const existing = await prisma.user.count();
  if (existing > 0) {
    console.log('Database already has users. Seed skipped. Use "npm run db:reset" to rebuild demo data.');
    return;
  }
  console.log('Seeding FRUIT ERP demo data...');
  const today = businessToday();

  await prisma.settings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      businessName: 'FRUIT Wholesale Mandi',
      address: 'Shop 12, Fruit Market Road, Nashik, Maharashtra 422001',
      phone: '+91 98765 43210',
      email: 'sales@fruitwholesale.local',
      gstEnabled: false,
      gstRate: 0,
      invoiceFooter: 'Goods once sold will be weighed and checked in the presence of both parties. Thank you for your business.',
      backupEnabled: true,
      backupIntervalHours: 24,
      backupKeepCount: 14,
    },
  });
  await getSettings(prisma);

  // Users
  const owner = await prisma.user.create({
    data: { name: 'Owner', email: env.seedAdminEmail.toLowerCase(), passwordHash: await bcrypt.hash(env.seedAdminPassword, 12), role: Role.OWNER },
  });
  const billingUser = await prisma.user.create({
    data: { name: 'Priya Billing', email: 'billing@fruiterp.local', passwordHash: await bcrypt.hash('Billing@12345', 12), role: Role.BILLING },
  });
  await prisma.user.create({
    data: { name: 'Ramesh Stock', email: 'stock@fruiterp.local', passwordHash: await bcrypt.hash('Stock@12345', 12), role: Role.STOCK },
  });
  const collectionUser = await prisma.user.create({
    data: { name: 'Suresh Collection', email: 'collection@fruiterp.local', passwordHash: await bcrypt.hash('Collect@12345', 12), role: Role.COLLECTION },
  });
  await prisma.user.create({
    data: { name: 'Anita Accounts', email: 'accounts@fruiterp.local', passwordHash: await bcrypt.hash('Accounts@12345', 12), role: Role.ACCOUNTANT },
  });

  // Customers
  const customerSeed: [string, string, number, number][] = [
    ['Sharma Fruit Stall', '9876500001', 0, 150000],
    ['Gupta Traders', '9876500002', R(8000), 200000],
    ['Maa Bhawani Fruits', '9876500003', 0, 100000],
    ['Krishna Fruit Center', '9876500004', R(-2500), 80000],
    ['Balaji Enterprise', '9876500005', 0, 250000],
    ['Sai Fruit Mart', '9876500006', 0, 120000],
    ['Verma General Store', '9876500007', 0, 60000],
    ['Shree Ganesh Fruits', '9876500008', 0, 150000],
    ['Jain Brothers', '9876500009', R(3500), 180000],
    ['Metro Fresh Mart', '9876500010', 0, 300000],
    ['Laxmi Fruit Stall', '9876500011', 0, 50000],
    ['Walk-in Cash Customer', '', 0, 0],
  ];
  const customers: { id: string; name: string; creditLimit: number }[] = [];
  for (const [name, mobile, opening, limit] of customerSeed) {
    const code = await nextNoWithFormat(prisma, 'customer', 'CUS-{SEQ:4}', new Date());
    const c = await prisma.customer.create({
      data: { code, name, mobile, address: 'Nashik Market Area', openingBalance: opening, creditLimit: limit },
    });
    if (opening !== 0) {
      await addCustomerLedger(prisma, {
        customerId: c.id, date: d(addDays(today, -60)), type: 'OPENING', refType: 'OPENING', description: 'Opening balance',
        debit: opening > 0 ? opening : 0, credit: opening < 0 ? -opening : 0, createdById: owner.id,
      });
    }
    customers.push({ id: c.id, name: c.name, creditLimit: c.creditLimit });
  }

  // Suppliers
  const supplierSeed: [string, string, number][] = [
    ['Nashik Farms Produce', '9822000001', 0],
    ['Ratnagiri Alphonso Co.', '9822000002', R(12000)],
    ['Solapur Pomegranate Growers', '9822000003', 0],
    ['Kashmir Apple Traders', '9822000004', R(15000)],
    ['Junagadh Banana Cooperative', '9822000005', 0],
    ['Local Mixed Fruit Suppliers', '9822000006', R(-3000)],
  ];
  const suppliers: { id: string; name: string }[] = [];
  for (const [name, mobile, opening] of supplierSeed) {
    const code = await nextNoWithFormat(prisma, 'supplier', 'SUP-{SEQ:4}', new Date());
    const s = await prisma.supplier.create({ data: { code, name, mobile, address: 'Mandi Yard', openingBalance: opening } });
    if (opening !== 0) {
      await addSupplierLedger(prisma, {
        supplierId: s.id, date: d(addDays(today, -60)), type: 'OPENING', refType: 'OPENING', description: 'Opening balance',
        debit: opening < 0 ? -opening : 0, credit: opening > 0 ? opening : 0, createdById: owner.id,
      });
    }
    suppliers.push({ id: s.id, name: s.name });
  }
  const supplierByName = new Map(suppliers.map((s) => [s.name, s]));

  // Products
  const products: { id: string; meta: SeedProduct; rates: Record<string, number>; conv: Record<string, number> }[] = [];
  for (const p of PRODUCTS) {
    const code = await nextNoWithFormat(prisma, 'product', 'PRD-{SEQ:4}', new Date());
    const created = await prisma.product.create({
      data: {
        code, fruitName: p.fruitName, variety: p.variety, category: p.category, purchaseUnit: p.purchaseUnit, sellingUnit: p.sellingUnit,
        defaultPurchaseRate: p.defaultPurchaseRate, defaultSellingRate: p.defaultSellingRate, minStockKg: p.minStockKg, active: true,
        unitRates: { createMany: { data: p.rates } },
        unitConversions: { createMany: { data: p.conv.map((c) => ({ unit: c.unit, kgPerUnit: c.kgPerUnit, verified: true, note: 'Typical weight; always enter actual weight at purchase and sale.' })) } },
      },
    });
    products.push({
      id: created.id, meta: p,
      rates: Object.fromEntries(p.rates.map((r) => [r.unit, r.rate])),
      conv: Object.fromEntries(p.conv.map((c) => [c.unit, c.kgPerUnit])),
    });
  }

  // Purchases and sales across the last 60 days.
  const purchaseIds: { id: string; date: string }[] = [];
  const saleIds: { id: string; date: string; balanceDue: number; customerId: string }[] = [];

  for (let offset = -60; offset <= 0; offset += 1) {
    const day = addDays(today, offset);

    if (offset % 3 === 0) {
      const chosen = shuffle(products).slice(0, 4);
      const items = chosen.map((p) => {
        const unit = p.meta.purchaseUnit;
        let quantity: number;
        let weightKg: number;
        if (unit === 'KG') {
          quantity = randInt(50, 110) + (offset === 0 ? 20 : 0);
          weightKg = quantity;
        } else {
          quantity = randInt(8, 22);
          const per = p.conv[unit] || 1;
          weightKg = round3(quantity * per + (rnd() - 0.5) * per * 1.5).toNumber();
        }
        return { productId: p.id, quantity, unit, weightKg, rate: p.meta.defaultPurchaseRate, rateUnit: unit };
      });
      const supplier = supplierByName.get(PRODUCT_SUPPLIER[chosen[0].meta.fruitName]) || suppliers[0];
      const chargeFactor = 1 + rnd();
      const chargeAmounts = {
        transportCharges: R(Math.round(350 * chargeFactor)),
        loadingCharges: R(Math.round(120 * chargeFactor)),
        unloadingCharges: R(Math.round(80 * chargeFactor)),
        otherCharges: rnd() < 0.4 ? R(100) : 0,
      };
      const subtotalExact = items.reduce((s, i) => {
        const basis = i.rateUnit === i.unit ? i.quantity : i.weightKg;
        return s + Math.round(basis * i.rate);
      }, 0);
      const totalExact = subtotalExact + chargeAmounts.transportCharges + chargeAmounts.loadingCharges + chargeAmounts.unloadingCharges + chargeAmounts.otherCharges;
      const paidMode = rnd();
      let paidFraction = paidMode < 0.35 ? 1 : paidMode < 0.7 ? 0.6 : 0;
      if (offset === 0) paidFraction = 0.7;
      const paidAmount = Math.min(totalExact, Math.floor((totalExact * paidFraction) / 100) * 100);
      const method = paidAmount > 0 ? pick(['CASH', 'UPI', 'BANK'] as const) : 'CREDIT';
      const purchase = await createPurchase({
        supplierId: supplier.id,
        supplierInvoiceNo: `BILL-${String(Math.abs(offset) + 100)}`,
        purchaseDate: day,
        items,
        ...chargeAmounts,
        paidAmount,
        paymentMethod: method,
        notes: 'Demo purchase entry',
      }, owner.id);
      purchaseIds.push({ id: purchase.id, date: day });
    }

    // Wastage on a few days.
    if (offset >= -20 && offset <= 0 && offset % 4 === 0) {
      const activeLots = await prisma.inventoryLot.findMany({
        where: { status: 'ACTIVE', remainingWeightKg: { gt: 8 } },
        include: { product: true },
        take: 40,
      });
      if (activeLots.length > 0) {
        const lot = pick(activeLots);
        const waste = round3(randInt(5, 25) / 10).toNumber();
        try {
          await createWastage({
            productId: lot.productId, lotId: lot.id, weightKg: waste,
            reason: pick(['ROTTEN', 'SPOILAGE', 'DAMAGED', 'HANDLING']), date: day,
            notes: 'Demo wastage entry',
          }, billingUser.id);
        } catch {
          // Ignore if the lot does not have enough stock for the random wastage weight.
        }
      }
    }

    // Sales for the day.
    const count = offset === 0 ? 14 : offset >= -14 ? 7 : 4;
    for (let i = 0; i < count; i += 1) {
      const stock = await getStockSummary(prisma);
      const stockMap = new Map(stock.map((s) => [s.productId, s.stockWeightKg]));
      const available = products.filter((p) => (stockMap.get(p.id) || 0) > 12);
      if (available.length === 0) break;
      const chosen = shuffle(available).slice(0, Math.min(available.length, randInt(2, 4)));
      const items = chosen.map((p) => {
        const unit = p.meta.sellingUnit;
        const rate = p.rates[unit] || p.meta.defaultSellingRate;
        if (unit === 'KG') {
          const qty = randInt(4, 22);
          return { productId: p.id, quantity: qty, unit, weightKg: qty, rate, rateUnit: unit };
        }
        const per = p.conv[unit] || 1;
        const maxQty = Math.max(1, Math.min(5, Math.floor(((stockMap.get(p.id) || 0) - 1) / per)));
        const qty = randInt(1, maxQty);
        const weightKg = round3(qty * per + (rnd() - 0.5) * per * 0.25).toNumber();
        return { productId: p.id, quantity: qty, unit, weightKg: Math.max(0.1, weightKg), rate, rateUnit: unit };
      });

      // Payment pattern.
      const patternRoll = rnd();
      const creditCustomers = customers.filter((c) => c.creditLimit > 0);
      let customer = pick(customers);
      const approxTotal = items.reduce((s, it) => s + Math.round(it.quantity * it.rate), 0);
      let payments: { method: 'CASH' | 'UPI' | 'BANK'; amount: number }[] = [];
      if (patternRoll < 0.45) {
        customer = customers[customers.length - 1];
        payments = [{ method: 'CASH', amount: approxTotal }];
      } else if (patternRoll < 0.58) {
        payments = [{ method: 'UPI', amount: approxTotal }];
      } else if (patternRoll < 0.68) {
        payments = [{ method: 'BANK', amount: approxTotal }];
      } else if (patternRoll < 0.86) {
        customer = pick(creditCustomers);
        payments = []; // full credit
      } else {
        customer = pick(creditCustomers);
        const cashPart = Math.floor(approxTotal * 0.4 / 100) * 100;
        const upiPart = Math.floor(approxTotal * 0.25 / 100) * 100;
        payments = [{ method: 'CASH', amount: cashPart }, { method: 'UPI', amount: upiPart }];
      }
      // Make sure the received total never exceeds the exact invoice total (computed later in createSale).
      try {
        const { sale } = await createSale({
          customerId: customer.id,
          date: day,
          items,
          invoiceDiscount: 0,
          notes: 'Demo invoice',
          payments,
        }, rnd() < 0.8 ? billingUser.id : owner.id);
        saleIds.push({ id: sale.id, date: day, balanceDue: sale.balanceDue, customerId: sale.customerId });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (!msg.includes('Amount received cannot be more than')) console.warn('Seed sale skipped:', msg);
      }
    }
  }
  console.log(`Created ${purchaseIds.length} purchases and ${saleIds.length} sales.`);

  // Customer collections later against older unpaid invoices.
  const oldCreditSales = await prisma.sale.findMany({
    where: { balanceDue: { gt: 0 }, status: { in: ['POSTED', 'PARTIALLY_RETURNED'] }, date: { lt: d(today) } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  let collections = 0;
  for (const inv of oldCreditSales) {
    if (rnd() > 0.62) continue;
    const invDate = inv.date.toISOString().slice(0, 10);
    const maxDaysLater = Math.max(1, Math.round((d(today).getTime() - inv.date.getTime()) / 86400000));
    const payDate = addDays(invDate, randInt(1, maxDaysLater));
    const current = await prisma.sale.findUnique({ where: { id: inv.id } });
    if (!current || current.balanceDue <= 0) continue;
    const partial = rnd() < 0.3;
    const amount = partial ? Math.max(100, Math.floor((current.balanceDue * (0.4 + rnd() * 0.3)) / 100) * 100) : current.balanceDue;
    try {
      await createCustomerPayment({
        customerId: inv.customerId, date: payDate, amount: Math.min(amount, current.balanceDue),
        method: pick(['CASH', 'UPI', 'BANK'] as const), reference: `COLL-${collections + 1}`,
        notes: 'Demo collection', allocations: [{ invoiceId: inv.id, amount: Math.min(amount, current.balanceDue) }],
      }, collectionUser.id);
      collections += 1;
    } catch (error) {
      console.warn('Seed collection skipped:', error instanceof Error ? error.message : error);
    }
  }
  // Two unapplied advance receipts.
  await createCustomerPayment({ customerId: customers[4].id, date: addDays(today, -3), amount: R(5000), method: 'UPI', reference: 'ADV-001', notes: 'Advance for next week supply' }, collectionUser.id);
  await createCustomerPayment({ customerId: customers[7].id, date: addDays(today, -1), amount: R(3000), method: 'CASH', notes: 'Advance received' }, collectionUser.id);

  // Supplier payments later against older unpaid purchases.
  const openPurchases = await prisma.purchase.findMany({ where: { paidAmount: { lt: prisma.purchase.fields.totalAmount }, purchaseDate: { lt: d(today) } }, orderBy: [{ purchaseDate: 'asc' }] });
  let supplierPayments = 0;
  for (const pur of openPurchases) {
    if (rnd() > 0.55) continue;
    const pDate = pur.purchaseDate.toISOString().slice(0, 10);
    const maxDays = Math.max(1, Math.round((d(today).getTime() - pur.purchaseDate.getTime()) / 86400000));
    const payDate = addDays(pDate, randInt(1, maxDays));
    const current = await prisma.purchase.findUnique({ where: { id: pur.id } });
    if (!current) continue;
    const due = current.totalAmount - current.paidAmount;
    if (due <= 0) continue;
    const amount = rnd() < 0.3 ? Math.max(100, Math.floor((due * 0.5) / 100) * 100) : due;
    try {
      await createSupplierPayment({
        supplierId: pur.supplierId, date: payDate, amount: Math.min(amount, due), method: pick(['CASH', 'BANK', 'UPI'] as const),
        reference: `SPAY-${supplierPayments + 1}`, notes: 'Demo supplier payment', allocations: [{ purchaseId: pur.id, amount: Math.min(amount, due) }],
      }, owner.id);
      supplierPayments += 1;
    } catch (error) {
      console.warn('Seed supplier payment skipped:', error instanceof Error ? error.message : error);
    }
  }
  // One unapplied supplier advance.
  await createSupplierPayment({ supplierId: suppliers[3].id, date: addDays(today, -2), amount: R(4000), method: 'BANK', reference: 'ADV-SUP-1', notes: 'Advance for next apple lot' }, owner.id);

  // Operating expenses.
  const expenseRows: [number, string, string, number, 'CASH' | 'UPI' | 'BANK'][] = [
    [startOfMonth(today), 'RENT', 'Monthly shop rent', R(25000), 'BANK'],
    [startOfMonth(today), 'SALARIES', 'Staff salary - first payment', R(32000), 'BANK'],
    [addDays(today, -18), 'ELECTRICITY', 'Cold storage electricity bill', R(6800), 'UPI'],
    [addDays(today, -12), 'PACKAGING', 'Cartons and packing tape', R(2400), 'CASH'],
    [addDays(today, -7), 'MAINTENANCE', 'Weighing scale repair', R(950), 'CASH'],
    [addDays(today, -4), 'PHONE_INTERNET', 'Monthly internet bill', R(799), 'UPI'],
    [addDays(today, -1), 'FUEL', 'Delivery van diesel', R(1800), 'CASH'],
    [today, 'FUEL', 'Tempo fuel for morning market run', R(650), 'CASH'],
    [today, 'PACKAGING', 'Packing bags and crates', R(420), 'UPI'],
    [today, 'OTHER', 'Tea and refreshments for loading staff', R(160), 'CASH'],
  ];
  const accountant = await prisma.user.findUniqueOrThrow({ where: { email: 'accounts@fruiterp.local' } });
  for (const [offset, category, description, amount, method] of expenseRows) {
    await createExpense({ date: offset, category, description, amount, method, notes: 'Demo expense' }, accountant.id);
  }

  // Closing stock top-up: bring most products to a healthy stock level for the demo.
  // Custard Apple is left out so at least one low-stock alert stays visible on the dashboard.
  {
    const stockNow = await getStockSummary(prisma);
    const stockMapNow = new Map(stockNow.map((s) => [s.productId, s.stockWeightKg]));
    const topUpItems = products
      .filter((p) => p.meta.fruitName !== 'Custard Apple')
      .map((p) => {
        const current = stockMapNow.get(p.id) || 0;
        const target = Math.max(p.meta.minStockKg * 3, 120);
        const needed = Math.max(0, target - current);
        const unit = p.meta.purchaseUnit;
        if (unit === 'KG') {
          const quantity = Math.ceil(needed);
          return { productId: p.id, quantity, unit, weightKg: quantity, rate: p.meta.defaultPurchaseRate, rateUnit: unit };
        }
        const per = p.conv[unit] || 1;
        const quantity = Math.max(1, Math.ceil(needed / per));
        const weightKg = round3(quantity * per + (rnd() - 0.5) * per * 0.5).toNumber();
        return { productId: p.id, quantity, unit, weightKg: Math.max(0.1, weightKg), rate: p.meta.defaultPurchaseRate, rateUnit: unit };
      })
      .filter((it) => it.quantity > 0);
    const topUpSupplier = supplierByName.get('Local Mixed Fruit Suppliers') || suppliers[0];
    if (topUpItems.length > 0) {
      const topUp = await createPurchase({
        supplierId: topUpSupplier.id,
        supplierInvoiceNo: 'STOCK-TOPUP-01',
        purchaseDate: today,
        items: topUpItems,
        transportCharges: R(500),
        loadingCharges: R(150),
        unloadingCharges: R(100),
        paidAmount: 0,
        paymentMethod: 'CREDIT',
        notes: 'Demo closing stock purchase',
      }, owner.id);
      purchaseIds.push({ id: topUp.id, date: today });
      console.log(`Stock top-up purchase added with ${topUpItems.length} products.`);
    }
  }

  // Two partial sale returns with credit notes (one restocked, one partly damaged).
  const returnCandidates = await prisma.sale.findMany({
    where: { date: { lte: d(addDays(today, -2)) }, status: 'POSTED', cogs: { gt: 0 } },
    orderBy: [{ date: 'desc' }],
    take: 20,
  });
  let returnsDone = 0;
  for (const cand of returnCandidates) {
    if (returnsDone >= 2) break;
    const detail = await getSaleDetail(prisma, cand.id);
    if (!detail || detail.items.length === 0) continue;
    const item = pick(detail.items);
    const retWeight = Math.min(Number(item.weightKg) * 0.15, 3);
    if (retWeight <= 0.05) continue;
    const returnsDate = addDays(today, returnsDone === 0 ? 0 : -1);
    if (returnsDate < cand.date.toISOString().slice(0, 10)) continue;
    try {
      await createSaleReturn(cand.id, {
        date: returnsDate, reason: returnsDone === 0 ? 'Quality issue - customer returned part of lot' : 'Overripe fruit returned by customer',
        notes: 'Demo sale return', settlement: 'CREDIT', requestId: `seed-return-${returnsDone + 1}`,
        items: [{ saleItemId: item.id, weightKg: Math.round(retWeight * 1000) / 1000, restockWeightKg: returnsDone === 0 ? Math.round(retWeight * 1000) / 1000 : Math.round(retWeight * 0.7 * 1000) / 1000 }],
      }, owner.id);
      returnsDone += 1;
    } catch (error) {
      console.warn('Seed return skipped:', error instanceof Error ? error.message : error);
    }
  }

  console.log(`Created ${collections} customer collections, ${supplierPayments} supplier payments, ${expenseRows.length} expenses, ${returnsDone} returns.`);
  console.log('\nDemo login accounts:');
  console.log(`  Owner/Admin : ${env.seedAdminEmail} / ${env.seedAdminPassword}`);
  console.log('  Billing     : billing@fruiterp.local / Billing@12345');
  console.log('  Stock       : stock@fruiterp.local / Stock@12345');
  console.log('  Collection  : collection@fruiterp.local / Collect@12345');
  console.log('  Accountant  : accounts@fruiterp.local / Accounts@12345');
  console.log('\nSeed complete. Change the Owner password after first login.');
}

function roundInt(n: number, _digits = 0): number {
  return Math.round(n);
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
