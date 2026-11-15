# Phase 4–5 contract: admin products, inventory, orders

Shared rules for the parallel work on phases 4 (products + inventory admin) and 5 (order management).
The Prisma schema in `apps/api/prisma/schema.prisma` already has every model used here. Do not change the schema.

## Conventions

- All routes are mounted in `apps/api/src/app.ts` behind `requireStaff` and a role check (see Roles). `req.staff` is the signed-in `User`.
- Validate every body and query with Zod. Throw `HttpError` from `src/middleware/error.ts` for 4xx.
- Money is integer paise. Dates are ISO strings in JSON.
- List endpoints take `?q=&page=&pageSize=` (pageSize max 100) and return `{ items, total, page, pageSize }`.
- The admin app calls the API through `apps/admin/src/lib/api.ts` helpers. Put each module's client functions in its
  own file, `apps/admin/src/lib/<module>.ts`. Do not edit `api.ts` except to add a generic helper you need.
- Admin pages live in `apps/admin/src/pages/<module>/`. Use the UI kit in `apps/admin/src/components/ui/`.
  Shopify-admin patterns: index tables with search + filters, detail pages built from cards, sticky save bar.
- Do not edit `apps/admin/src/router.tsx` or `apps/admin/src/components/Layout.tsx`. Report the routes and nav entries you need;
  the lead wires them.

## Roles (`apps/api/src/lib/access.ts`)

Staff roles are `DEVELOPER`, `OWNER`, `STORE_STAFF`, `STAFF` (migration `20261114140000_roles` mapped ADMIN to OWNER,
MANAGER to STORE_STAFF, STAFF and CASHIER to STAFF). The API is the real control: `requireRole(...access.<area>)` at the
mounts in `app.ts`. The apps hide what the API would reject and show a "no access" screen for blocked apps or URLs.

| Area | DEVELOPER | OWNER | STORE_STAFF | STAFF |
| --- | --- | --- | --- | --- |
| Orders, settings, dashboard, CMS, ops (customers, reports, staff) | yes | yes | no | no |
| Products, inventory writes (receive, adjust, transfers, locations, history) | yes | yes | yes | no |
| Inventory `GET /locations`, `/levels`, `/low-stock` | yes | yes | yes | allowed shops only |
| POS (every endpoint) | yes | yes | no | allowed shops only |
| OTP requests | yes | yes | with `canSendOtp` | with `canSendOtp` |

- Allowed shops (`allowedLocationIds`): a STAFF member's StaffLocation shops, or every active STORE when they have none.
  Other roles get `null` (all locations). Another shop's id is a 403; lists are filtered.
- `GET /api/admin/auth/me` and the login response return `{ id, name, username, role, canSendOtp, allowedLocationIds }`.
- Staff management: only a DEVELOPER may create, edit or reset a DEVELOPER account or grant the role. Nobody may change
  their own role or deactivate themselves. At least one active DEVELOPER or OWNER must remain.
- `npm run admin:create -w @boon/api -- ... --role DEVELOPER|OWNER|STORE_STAFF|STAFF` (default OWNER).

## Stock (`apps/api/src/lib/stock.ts`)

- All stock is received at the `MAIN` warehouse (`MAIN_LOCATION_CODE`). From there it is transferred to the shops
  (type `STORE`) and to the website (`WEB`, type `ONLINE`, `ONLINE_LOCATION_CODE`).
- `InventoryLevel` is the quantity per variant per location. Every change writes one `StockMovement`.
- `ProductVariant.stock` is the online sellable quantity. It always equals the quantity at the `WEB` location.
  The website sells only stock transferred to `WEB`; staff can also set the `WEB` quantity directly with `POST /adjust`.
- Use `applyStockChange(tx, change)` for every stock change, inside a transaction. It updates the level,
  mirrors WEB into `ProductVariant.stock`, and writes the movement. A decrement below zero throws 409.
- Online checkout and release already update `ProductVariant.stock` with a conditional update. They also call
  `recordOnlineMirror` so the WEB level and the movement log stay in step.
- `MAIN` and `WEB` cannot be renamed or deactivated. Type `ONLINE` cannot be created through the API; only the
  seeded `WEB` location has it, and it keeps that type on edit.

## Products — `/api/admin/products`

- `GET /` list (filters: `categoryId`, `active`, `lowStock`). `GET /:id` detail with variants, images, levels.
- `POST /`, `PUT /:id`: name, description, gender (default UNISEX), isActive, categoryId, collectionIds, variants
  (sku, label, ageBand, mrp, price, barcode, isActive, sortOrder). Slug is generated from the name and kept unique.
- Subcategory: the form picks a category or creates one inline with `{ newSubcategory: { name, parentId } }`.
  `parentId` must be one of the 4 top-level categories. Slug is generated.
- On every save, set `Product.price` / `Product.mrp` from the cheapest active variant.
- New variants start with 0 stock. Stock is changed only through inventory endpoints.
- `GET /categories` returns the tree for the picker.
- Images: `POST /:id/images` (multipart, jpeg/png/webp, max 5 MB, max 10 per product), `PATCH /:id/images/order`,
  `DELETE /:id/images/:imageId`. Files go to `uploadDir()` under a random `storageKey`; `url` = `/uploads/<storageKey>`.
  Check the file signature, not only the MIME header.

## Inventory — `/api/admin/inventory`

- `GET /locations`, `POST /locations`, `PUT /locations/:id` (WAREHOUSE or STORE; ONLINE is reserved for WEB).
- `GET /levels?locationId=&q=&lowStock=` per-variant quantity and threshold. `PUT /levels/:id/threshold`.
- `GET /low-stock` rows where quantity ≤ lowStockThreshold.
- `POST /adjust` `{ locationId, variantId, delta | setTo, reason: RECEIVE | ADJUST, note }`.
- `GET /movements?variantId=&locationId=` movement log, newest first.
- Transfers: `GET /transfers`, `POST /transfers` (DRAFT), `POST /transfers/:id/send` (TRANSFER_OUT at source),
  `POST /transfers/:id/receive` (TRANSFER_IN at destination), `POST /transfers/:id/cancel` (DRAFT only, or SENT
  which returns stock to the source). Transfer number from `NumberSequence` key `transfer` (`TR-000001`).

## Orders — `/api/admin/orders`

- `GET /` list (filters: `status`, `channel`, date range, `q` = order no / phone / name). `GET /:orderNo` detail with
  items, payments, events, shipment, invoice, message logs.
- Status flow: PAID → PACKED → SHIPPED → DELIVERED. PAID or PACKED → CANCELLED (reason required). Any other
  transition returns 409. Every transition writes an `OrderStatusEvent`.
- Cancel restocks every item at WEB with `applyStockChange` reason `ORDER_CANCEL`.
- SHIPPED requires `{ courier, trackingNo?, trackingUrl? }` and creates `OrderShipment`.
- `PATCH /:orderNo/note` internal note.
- `GET /:orderNo/message/:key` returns `{ text, waUrl }`: the template filled with `{name} {orderNo} {items} {total}
  {courier} {trackingNo} {trackingUrl}`, and `https://wa.me/<91phone>?text=<encoded>`. `POST /:orderNo/message/:key/log`
  writes a `MessageLog` with the staff user. The admin button opens `waUrl` and then logs it.
- Invoice: `POST /:orderNo/invoice` creates one (number from `NumberSequence` key `invoice`, `BB-2026-000001`) for PAID
  or later orders. `GET /:orderNo/invoice.pdf` streams a PDF with `pdfkit`. No GST: no GSTIN and no tax lines.

## Settings — `/api/admin/settings`

- `GET /templates`, `PUT /templates/:key` (body ≤ 1000 chars). Seed defaults for every `MessageTemplateKey`.
- `GET /` and `PUT /` for store settings kept in `Setting`: delivery fee, free-delivery threshold, store name, phone.

## Dashboard — `/api/admin/dashboard`

- `GET /summary`: orders to pack (PAID), to ship (PACKED), today's paid revenue and count, low-stock count,
  pending OTP requests.
