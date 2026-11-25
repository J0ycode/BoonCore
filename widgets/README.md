# Home-screen sales widgets

Show today's sales per shop, the website and the total on your phone's home screen. The widget reads
`GET /api/widget/today-sales`, which returns totals only: no bills, customers or products.

Shop figures match the ops Bills page for the day (bills, sales, returns, net = sales - returns). The
website figure matches the ops Reports page (paid website orders). Total = shop net + website sales.

## Look (Boon Baby theme)

| | Light | Dark |
| --- | --- | --- |
| Small | ![small light](previews/small-light.png) | ![small dark](previews/small-dark.png) |
| Medium | ![medium light](previews/medium-light.png) | ![medium dark](previews/medium-dark.png) |
| Large | ![large light](previews/large-light.png) | ![large dark](previews/large-dark.png) |

These are mockups from an HTML copy of the design (sample figures), not phone screenshots. On the iPhone
the font is Apple's rounded system font, the closest built-in match to Poppins.

What changed in the branded version:

- Cream-to-white background in light mode, deep ink/navy in dark mode, ink text `#16152B`.
- Boon Baby logo mark (from `https://www.boonbaby.in/brand/icon.png`), saved on the phone and refreshed
  weekly, so it still shows offline. No logo if it was never downloaded.
- Sky, berry and tangerine bars under the title. Each shop has a coloured dot (sky, berry), the website
  row is tangerine, the total is berry.
- Large size added: sales and returns per shop, and today against yesterday. Yesterday's figures are
  fetched once a day and kept on the phone.
- When the server cannot be reached, the last figures are shown greyed out with their time. When the key
  is not valid, saved figures are deleted and only the message is shown.

## 1. Create a key (once per phone)

1. Open ops > Settings & security > Widget keys. Only the owner and developer see this page.
2. Type a name such as "Owner's iPhone" and tap "Create widget key".
3. Copy the key (Android app or iPhone) or the widget URL (KWGT). They are shown only once.

## 2a. iPhone (Scriptable)

1. Install "Scriptable" from the App Store.
2. In Scriptable tap "+", paste the whole of `scriptable/boonbaby-sales.js`, and name it "Boon Baby sales".
3. Check `OPS_URL` at the top is the ops site address.
4. Long-press the home screen > "+" > Scriptable > choose Small, Medium or Large > Add Widget.
5. Long-press the new widget > Edit Widget. Script: "Boon Baby sales". Parameter: paste the key.
   When interacting: "Open URL" (the widget already opens ops when tapped).
6. It refreshes about every 15 minutes (iOS decides the exact time). Tap it to open ops.

You can paste the key into `CONFIG.KEY` in the script instead of the Parameter field.

Other settings at the top of the script:

- `THEME`: `"auto"` follows the phone's light/dark mode; `"light"` or `"dark"` forces one look.
- `SHOW_WEBSITE`: `false` hides the website row. The total still includes website sales.

## 2b. Android: Boon Baby Sales app (recommended)

Easier than KWGT, and the key never goes in a link. Details and build steps: `android/README.md`.

1. On the phone, open ops > Settings & security > Widget keys > "Download the Android app" and open the
   downloaded file. If Android asks, allow installing apps from this source (browser or Files app).
2. Open Boon Baby Sales, paste the key from step 1 (or tap "Open in Android app" when the key is shown),
   tap Test, then Save. Pick Auto, Light or Dark, and whether to show the website row.
3. Long-press the home screen > Widgets > Boon Baby Sales. Resize it to about 4x4 for the large view with
   sales, returns and the comparison with yesterday.
4. It refreshes every 15 minutes; tap the refresh icon to update now. Tap the widget to open ops.

## 2c. Android (KWGT, older setup)

Still works. Follow `kwgt/README.md`. It uses the widget URL from step 1.

## Security

- A key can only read the day's totals. It cannot sign in to ops or change anything.
- Lost or sold a phone? Revoke its key in ops > Widget keys. It stops working at once.
- The KWGT URL contains the key. Treat it like a password: do not share it or screenshot it.
- The iPhone script sends the key in the `Authorization` header, never in the link. Our server deletes
  `?key=` from its access logs, but Cloudflare (in front of the server) can still see the full link.
- Each key is limited to 60 requests a minute. "Last used" on the Widget keys page shows if a key is
  still in use; revoke keys you no longer recognise.
