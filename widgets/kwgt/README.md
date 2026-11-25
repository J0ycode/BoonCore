# Boon Baby sales widget for Android (KWGT)

KWGT reads the sales with its web-get function `$wg(url, json, path)$`. Each text item in the widget is
one formula. KWGT caches the download and shares it between all formulas that use the same URL, so the
server is called once per refresh, not once per field.

## What you need

- KWGT Kustom Widget Maker from the Play Store. Text formulas with `$wg()$` work in the free version;
  the Pro key is only needed to load saved presets.
- Your widget URL from ops: Settings & security > Widget keys > Create widget key > "Widget URL (KWGT)".
  It looks like `https://OPS-SITE/api/widget/today-sales?key=bbw_...`. Below it is written as `URL`.

## Step by step

1. Long-press the home screen > Widgets > KWGT > pick the 4x2 size and drop it on the home screen.
2. Tap the empty widget. KWGT opens the editor with a blank widget.
3. Background: open the "Background" tab, set Type to "Flat color", colour `#FFF8F1` (or `#1C1B22` for dark).
4. Tap "+" > "Stack Layout". Set Type to "Vertical", padding 12. Add all items below inside this stack.
5. For each line in the table, tap "+" > "Text", then tap the "Text" field > the formula button
   (`f(x)`) and paste the formula with `URL` replaced by your widget URL. Use the same URL every time.
6. Refresh: KWGT top-right menu (three dots) > Settings > "Refresh rate". Pick 15 minutes ("Normal") or
   longer. Also set Settings > "Web get" cache to the shortest option if it is offered.
7. Tap to open ops: select the root stack > "Touch" tab > "+" > Action "Open link", URL `https://OPS-SITE`.
8. Save (disk icon, top right). Go back to the home screen.

## Formulas

| Line | Formula |
| --- | --- |
| Title | `Today` |
| Shop 1 name | `$wg("URL", json, ".shops[0].name")$` |
| Shop 1 net | `$wg("URL", json, ".shops[0].netText")$` |
| Shop 2 name | `$wg("URL", json, ".shops[1].name")$` |
| Shop 2 net | `$wg("URL", json, ".shops[1].netText")$` |
| Shop 1 bills | `$wg("URL", json, ".shops[0].bills")$ bills` |
| Shop 1 returns | `$wg("URL", json, ".shops[0].returnsText")$` |
| Website | `Website $wg("URL", json, ".website.salesText")$ ($wg("URL", json, ".website.orders")$)` |
| Total | `Total $wg("URL", json, ".total.netText")$` |
| Updated | `updated $wg("URL", json, ".updatedText")$` |
| Date | `$wg("URL", json, ".date")$` |

Shops are listed in a fixed order (oldest shop first): `shops[0]`, `shops[1]`, and so on. Add a pair of
lines per shop if a shop is added later.

Error state: when the server cannot be reached or the key is revoked, the fields are empty. To show a
message instead, use for the Total line:

```
$if(wg("URL", json, ".total.netText")="", "Can't reach server", "Total " + wg("URL", json, ".total.netText"))$
```

## Simple layout

```
+--------------------------------------+
| Today                     (bold, pink)|
| Boon Baby shop              ₹12,340  |
| Boon Baby                    ₹8,210  |
| Website (3)                  ₹2,450  |
|--------------------------------------|
| Total                       ₹23,000  |
| updated 14:05             (small grey)|
+--------------------------------------+
```

For each shop row use a "Stack Layout" of Type "Horizontal" holding the name text (left) and the net
text (right, align right). Sizes: title 16, rows 14, total 18 bold, updated 10. Pink accent `#E2768C`,
text `#2B2A33`, grey `#77727F`.

## The key in the URL

KWGT cannot always send an `Authorization` header, so the key goes in the link (`?key=`). Anyone who sees
the link can read today's sales totals (nothing else). Do not share screenshots of the KWGT editor. If
the phone is lost, revoke the key in ops.
