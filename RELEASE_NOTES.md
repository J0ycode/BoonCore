# Release notes

What changed in each release, in plain words. Shown on the ops Releases page.
deploy/push.sh refuses to deploy a version that has no section here.
Each section starts with "## V<version> — <date>" and holds "### New", "### Improved" or "### Fixed" groups of "- " bullets.

## V1.23 — 2026-12-06

### New
- Owners and developers get a phone notification when a shop's day is closed: cash counted, bills and sales, variance and who closed it. Tapping it opens that day's Day close report. A later re-save says "Day close updated".
- "Day close" is a new notification type you can switch on or off for each device. It is on wherever sales notifications are on.

### Improved
- The "Sign in with fingerprint or Face ID" button shows only on phones where an owner or developer has set it up.

## V1.22 — 2026-12-05

### New
- Owners and developers can sign in with fingerprint or Face ID. Set it up once from the account menu ("Use fingerprint / Face ID on this phone", needs your password), then tap "Sign in with fingerprint or Face ID" on any staff app's login screen.
- One phone setup works on POS, store, admin and ops. Remove a phone from the same menu at any time.
- A password change, "sign out everywhere" or losing owner/developer access removes fingerprint / Face ID sign-in from every phone.

### Improved
- Ops opens on the Reports page with today's figures. Customers is still in the menu.

## V1.21 — 2026-12-05

### Improved
- The website category is now set per product only. Store categories no longer decide where a product shows on the website.
- Website categories page: a new list of live products with no website category, with search and paging. Set the category one at a time or for many at once. The count shows on the admin menu and home page.
- Publishing a product always asks for its website category if it has none.

## V1.20 — 2026-12-05

### Fixed
- The admin home page's "Paid today" card counted in-shop POS bills. It now shows only website orders and is labelled "Website orders paid today".

### Improved
- POS Sales on phones shows the same tidy bill cards as ops Bills: bill number, time, customer, items, payment, billed by and total. Tap a bill to reprint, edit, return or delete it.
- Owners can delete a bill from the bill page in POS.

## V1.19 — 2026-12-05

### New
- The website opens for orders at midnight on 15 December (India time). Until then every product shows "Launching 15 Dec" and the cart and checkout stay closed.
- Admin → Settings has a "Website launch" card to change the launch time or open ordering straight away.
- The admin home page shows how many people are on the website right now and how many have visited since launch.

### Improved
- Customers log in with just their name and mobile number. WhatsApp codes and OTPs are switched off for now.
- To protect accounts, someone who logs in this way sees saved addresses partly hidden, only a summary of older orders, no Boon Credits, and must enter a new delivery address. Every such login is recorded in the activity log.
- The website category menu now spreads across the full width, and the launch countdown is centred.
- POS on phones: the search bar and till status bar are more compact, long item names stop at two lines, amounts never break across lines, and the Pay bar is slimmer in landscape.

### Improved
- The website now has its own 4 main categories: Baby Clothing, Baby Accessories, Maternity Wear and Accessories, and Daily Essentials. The menu shows only these 4, and each one's page shows its subcategories as filters.
- New "Website categories" page in admin: rename the 4 main categories, and add, rename, reorder or delete their subcategories. Store and POS categories do not change.
- On the same page, link each store category to a website category so its products appear there automatically. The page lists any online product that has no website category yet.
- When publishing from the "From store" inbox or editing a product, you can pick its website category. It overrides the store category link.
- Old category links on the website go to the matching new category page.

## V1.18 — 2026-12-05

### Improved
- The test site now has one address, https://test.boonbaby.in. Its start page lets you pick Shop, Admin, Store, POS or Ops, and the TEST SITE strip has a "Switch dashboard" link.
- Apps on the test site cannot be installed as phone apps. The live apps are unchanged.

## V1.17 — 2026-12-04

### Fixed
- Android sales widget (app version 1.1): it no longer shows "Can't load widget". Install the update from ops → Settings → Widgets.
- The Android widget now says "No internet", "Key invalid" or "Refresh failed" instead of staying on "Loading…".

## V1.16 — 2026-12-04

### New
- New test site (test.boonbaby.in and test-admin, test-store, test-pos, test-ops): updates go there first, then are released to everyone.
- Only accounts ticked as Tester (ops → Settings & security → Testers) can sign in to the test site, and they can switch the role they act as. On the live site the tick changes nothing.
- The test site shows a red "TEST SITE" strip and is hidden from search engines.

### Improved
- The Day close page now shows a "Last day's count" card: the cash counted at the last close before this day, the notes and coins, who counted it and when.
- The printed day close slip uses bigger, easier-to-read text with more space between lines, and the main totals are bold. It still fits the 80 mm receipt roll. Sale bills are unchanged.
- Stock verification now shows each item's MRP in the list and on the count form (the selling price when no MRP is set).

## V1.15 — 2026-12-03

### Improved
- Owners and admins can now edit a POS bill at any time. The 1-hour limit is gone. Staff still cannot edit bills.
- Editing a bill from a day that is already closed shows a warning. The saved day close stays as it was, and the live day report, stock and credits follow the change.
- Cash entries (expense, cash in, cash out) keep their 60-minute edit limit.

## V1.14 — 2026-12-01

### Improved
- SKU is now optional when adding a product or a new size. Leave it empty and one is made for you: "B", the month the product was added, then the product number (for example B120052). Extra sizes get -2, -3 and so on.
- Stock import gives new sizes without a SKU the same kind of SKU instead of the old "BB" numbers. Existing SKUs are not changed.
- After adding stock, the list of what was added shows each size's SKU.

## V1.13 — 2026-12-01

### New
- "Damaged products" in the POS and store apps: any staff member can record a damaged item (torn, broken, stained, expired, defective from supplier or other) at their own shop. The stock goes down at once.
- The same page lists everything recorded, with filters for dates, shop, reason, staff and product, and totals. Owners also see the cost value.
- The person who recorded an entry can delete it within one hour; owners can delete any time. Deleting puts the stock back.
- Stock history now shows these as "Damaged".

## V1.12 — 2026-12-01

### Improved
- Supplier returns now have their own menu item, "Return supplier products", next to Purchase bills. The "Returns" button on the Purchase bills page is gone.

## V1.11 — 2026-12-01

### New
- When returning items on a purchase bill, you can now also add products that are not on that bill: search or scan, set the quantity, unit cost, tax % and the location the stock comes from.
- The unit cost and tax % fill in from the product's last purchase (or its cost price) and can be changed.
- New "New return" button on the Purchase returns page: pick a supplier and products to send back without a bill.
- Debit notes and the returns list show products not on the bill and returns with no bill.

### Improved
- Products added to a bill's return also lower what is owed on that bill.

## V1.10 — 2026-12-01

### New
- Return items to a supplier from a purchase bill: pick lines and quantities, give a reason, and the stock comes off automatically.
- Each return gets a printable debit note (DN number), and the amount still owed on the bill goes down by the returned value.
- New Purchase returns list with supplier, bill number and date filters; stock history shows "Purchase return".

## V1.9 — 2026-12-01

### New
- The Stock verification page now lists every size at the shop, marked Verified or Not verified since a chosen day (Today, This week, This month or any date).
- Verified sizes show when they were last counted, who counted, and the difference. A summary and progress bar show how much of the shop is done.
- Search by name, SKU or barcode, and filter by status, category, stock level and difference. Sort by name, quantity, last verified or difference.
- Tap any size in the list to count it. It turns Verified as soon as the count is saved.

### Fixed
- The scan bar on the Stock verification page says "Verify" instead of "Add", and no longer mentions F2.

## V1.8 — 2026-11-30

### New
- POS has a new Stock verification page. Scan or search a product, see what the system says, type how many are on the shelf and save. The shop's stock is set to the counted number.
- Each count is saved straight away and listed on the page with its difference, so nothing is lost if the page reloads. A big difference asks for a second confirm.
- Stock history in the admin and store apps shows these counts as "Stock verification", with who counted and when.

## V1.7 — 2026-11-28

### Improved
- POS Refresh button moved to the left of the shop name.

## V1.6 — 2026-11-28

### New
- Owners and developers can open the day close of any past day in the POS by picking a date. Past days are read-only.
- Ops has a Day close page: pick a day and a shop to see its bills, takings, cash count and every tally save.
- POS Refresh button next to the shop name reloads the latest data without touching the bill in progress.

## V1.5 — 2026-11-27

### New
- Website login by WhatsApp: the customer sends a code to the shop's WhatsApp and taps "Yes, log me in". It is free and stays off until the number is set up in admin → WhatsApp.
- Admin WhatsApp menu: settings, connection test, webhook details, login log and a setup guide.

### Improved
- Only owners can edit POS bills.

## V1.4 — 2026-11-26

### New
- POS bills can be edited for 1 hour after billing: add or remove products, change quantities, payment, customer, discount and staff. Stock and Boon Credits update, and the reprinted bill shows "Edited".
- Expense, cash in and cash out entries can be edited for 1 hour by the staff member who added them.
- "Chitty" option in cash expenses.
- Each staff member has a 2-digit staff number, shown in ops and in the POS staff pickers.
- Day close shows net sales after returns and the number of bills, below the float.

### Improved
- Bills show staff numbers instead of names, e.g. "Billed: 0307" (billed by 03, assisted by 07).
- Every edit is recorded with who made it, when, and what changed.

## V1.3 — 2026-11-25

### New
- Boon Baby Sales app for Android: a home-screen widget with today's sales per shop, no other apps needed. Download it from ops → Settings → Widgets, then tap "Open in Android app" to fill in the key.

## V1.2 — 2026-11-25

### Improved
- Releases page shows a short summary of what changed in each release.
- Sales widgets get the Boon Baby logo and brand colours, light and dark themes, a Large size with yesterday's comparison, and show the last figures when offline (update the script on each phone).

### Fixed
- Sales widget keys stop working as soon as the staff member who created them is deleted, deactivated or is no longer an owner or developer.

## V1.1 — 2026-11-25

### New
- Homepage photo banners.
- Countdown to the 10 December launch, with a button to join the WhatsApp launch list.
- Admin Marketing section: campaigns, calendar, plans, video scripts and posts (with Malayalam), copy caption, mark as posted and image downloads.
- Sales widgets for iPhone (Scriptable) and Android (KWGT), with a separate widget key for each phone in ops.
- Staff users can be deleted in ops Roles.

### Improved
- The bottom menu bar stays pinned on phones.
- Access logs hide widget keys.

## V1.0 — 2026-11-25

### Improved
- Website is faster: the page no longer jumps while it loads, and the first banner loads first.
- Swipe works on the built-in homepage slideshow.
- Apps update and reload by themselves, without asking. The POS never reloads during a bill, and no app reloads over an unsaved form or checkout.
- Release version numbers (V1.x) are shown in the staff apps and on the Releases page.
