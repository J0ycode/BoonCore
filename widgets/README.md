# Home-screen sales widgets

Show today's sales per shop, the website and the total on your phone's home screen. The widget reads
`GET /api/widget/today-sales`, which returns totals only: no bills, customers or products.

Shop figures match the ops Bills page for the day (bills, sales, returns, net = sales - returns). The
website figure matches the ops Reports page (paid website orders). Total = shop net + website sales.

## 1. Create a key (once per phone)

1. Open ops > Settings & security > Widget keys. Only the owner and developer see this page.
2. Type a name such as "Owner's iPhone" and tap "Create widget key".
3. Copy the key (iPhone) or the widget URL (Android). They are shown only once.

## 2a. iPhone (Scriptable)

1. Install "Scriptable" from the App Store.
2. In Scriptable tap "+", paste the whole of `scriptable/boonbaby-sales.js`, and name it "Boon Baby sales".
3. Check `OPS_URL` at the top is the ops site address.
4. Long-press the home screen > "+" > Scriptable > choose Small or Medium > Add Widget.
5. Long-press the new widget > Edit Widget. Script: "Boon Baby sales". Parameter: paste the key.
   When interacting: "Open URL" (the widget already opens ops when tapped).
6. It refreshes about every 15 minutes (iOS decides the exact time). Tap it to open ops.

You can paste the key into `CONFIG.KEY` in the script instead of the Parameter field.

## 2b. Android (KWGT)

Follow `kwgt/README.md`. It uses the widget URL from step 1.

## Security

- A key can only read the day's totals. It cannot sign in to ops or change anything.
- Lost or sold a phone? Revoke its key in ops > Widget keys. It stops working at once.
- The Android URL contains the key. Treat it like a password: do not share it or screenshot it.
- The iPhone script sends the key in the `Authorization` header, never in the link. Our server deletes
  `?key=` from its access logs, but Cloudflare (in front of the server) can still see the full link.
- Each key is limited to 60 requests a minute. "Last used" on the Widget keys page shows if a key is
  still in use; revoke keys you no longer recognise.
