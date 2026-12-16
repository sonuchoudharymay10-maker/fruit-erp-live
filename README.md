# FRUIT ERP

Wholesale fruit business ERP: billing, stock lots, customer and supplier accounts, expenses, accounting, reports, staff roles, audit log, GST settings, backup and offline billing.

- `web/` - React + TypeScript + Vite + Tailwind PWA frontend
- `server/` - Node + Express + TypeScript API, Prisma, PostgreSQL
- Integer paise for money, actual KG weights, FIFO lot costing

## Demo logins

| Role | Email | Password |
| --- | --- | --- |
| Owner | admin@fruiterp.local | Owner@12345 |
| Billing | billing@fruiterp.local | Billing@12345 |
| Stock | stock@fruiterp.local | Stock@12345 |
| Collection | collection@fruiterp.local | Collect@12345 |
| Accountant | accounts@fruiterp.local | Accounts@12345 |

Change the Owner password after first login. Each role sees only the pages and APIs it may use, and the server checks the role on every API call.

## Run locally

Requirements: Node 20+, PostgreSQL 16 (or use the included Docker Compose file).

1. Start the database: `docker compose up -d` (container `fruit-erp-postgres`, port `127.0.0.1:5436`).
2. Check `server/.env` against `server/.env.example`.
3. Install and prepare:
   ```
   npm install
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```
4. Build and start:
   ```
   npm run build
   APP_PORT=4000 npm start
   ```
   Open http://127.0.0.1:4000
   Set `APP_PORT` because some shells already set `PORT`.

For development: `npm run dev` starts the API (4000) and Vite (5173). Vite proxies `/api` to the API.

Rebuild the web frontend after frontend changes so the API serves the new files. Run `db:reset` only when you want to erase data and seed the demo again.

## Using the app

- **Dashboard** - real figures from invoices, collections, purchases, stock, expenses and wastage.
- **Billing / New Sale** - item rates per unit, actual KG weight, unit conversion prefill, item and invoice discount, split payments (Cash / UPI / Bank / Credit), print, PDF and WhatsApp share.
- **Invoice History** - view invoice, create sale return (credit note, restock all or part), cancel invoice (Owner only). Cancel is blocked when returns exist.
- **Customers / Suppliers** - ledger, invoices or purchases, payments, statement export.
- **Customer Payments / Supplier Payments** - pay against specific invoices or purchases, or hold an advance and allocate it later.
- **Purchases** - creates FIFO lots; transport, loading, unloading and other charges are added to landed cost.
- **Products / Inventory / Stock Movements / Wastage** - product units and rates, stock by product and FIFO lot, adjustments with approval, wastage by lot.
- **Expenses / Accounting / Reports** - expense entries, P&L and position summary, 33 reports with CSV, Excel and PDF export.
- **Staff & Users / Settings / Backup & Restore** - users and roles, business details, invoice numbering, GST (off by default, rate 0), backup files and restore.

## Offline billing

The web app is a PWA. After the first online login, the service worker caches the app shell, and the billing page caches customers, products and settings. A sale made without internet is stored in IndexedDB with a unique `clientTxnId`. When the connection returns, the queue syncs each sale to `POST /api/sales`.

- The server returns the existing invoice if the same `clientTxnId` arrives again (idempotent retry).
- The server checks real FIFO stock. If stock is short, it returns `409 STOCK_CONFLICT` and no invoice is posted. The queue marks the item as a conflict so the user can retry or remove it.
- The offline billing screen subtracts this device's pending invoice weights from its cached stock.
- Failed and conflicted items stay in the sync panel until the user resolves them.

## Money, stock and GST rules

- All money is stored as integer paise. KG weights use 3 decimals.
- Purchase charges are allocated across items to give landed cost per KG. Sales consume lots FIFO and store which lots each sale item used, so returns and cancellations reverse the correct cost.
- No sale may create negative stock.
- Returns restore only the weight marked for restock; damaged weight is not restocked.
- Net profit = net sales (invoices minus credit notes in period) minus FIFO COGS (net of restored cost) minus operating expenses, wastage and approved negative stock adjustments.
- GST is included in item rates. Enabling it only changes the tax breakup on invoices; it does not change invoice totals.
- Business dates are stored as UTC midnight date values; "today" follows `BUSINESS_TIMEZONE` (default `Asia/Kolkata`).

## Backups

Backups are JSON files in `server/backups`. Owner can create a manual backup, download it, upload a backup file to restore, or restore a stored backup. Restore creates a safety backup first and signs out all sessions. A scheduled backup runs every 30 minutes when due, based on Settings.

## Notes

- Root `package.json` maps `rollup` to `@rollup/wasm-node` because this Windows machine blocks the native Rollup binary. Remove the override on machines that allow it if you want the faster native build.
- To publish the app online with a public link, follow [DEPLOY.md](DEPLOY.md). It uses Render for the Node.js server and PostgreSQL database.
