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
3. Background: open the "Background" tab, set Type to "Flat color", colour `#FFF8F1` (or `#16152B` for dark).
   For the full brand look, follow "Branded layout" below instead of steps 3 to 5.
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

## Branded layout (Boon Baby theme)

There is no ready-to-import preset: a hand-made `.kwgt` file could not be checked on a phone, so build it
with these steps instead. It takes about 10 minutes. See `../previews/` for how it should look.

```
+--------------------------------------------+
| [logo] boon baby          Wed, 25 Nov 14:05 |
| === === ===   (sky, berry, tangerine bars)  |
| (sky)   Boon Baby shop  14 bills    ₹12,340 |
| (berry) Boon Baby        9 bills     ₹8,210 |
| (tang.) Website          3 orders    ₹2,450 |
|                                             |
| Total                              ₹23,000  |
+--------------------------------------------+
```

### Colours

| Use | Light | Dark |
| --- | --- | --- |
| Background (top to bottom gradient) | `#FFF8F1` to `#FFFFFF` | `#252447` to `#16152B` |
| Main text | `#16152B` | `#FFFFFF` |
| Grey text (bills, date, updated) | `#6E6C80` | `#A9A8C2` |
| Shop 1 dot / first bar | `#00AEEF` (sky) | same |
| Shop 2 dot / second bar | `#E6197E` (berry) | same |
| Website dot / third bar | `#F26522` (tangerine) | same |
| Total amount | `#E6197E` (berry) | same |

To follow the phone's dark mode, use a formula in a colour field instead of a fixed colour, for example
main text: `$if(si(darkmode)=1, "#FFFFFF", "#16152B")$`. Or make two widgets, one light and one dark.

### Font

Poppins is the brand font. KWGT does not include it by default:

1. On the phone, open https://fonts.google.com/specimen/Poppins and download the family (zip).
2. Unzip it and copy `Poppins-Regular.ttf`, `Poppins-Medium.ttf`, `Poppins-SemiBold.ttf` and
   `Poppins-Bold.ttf` into the phone folder `Kustom/fonts` (create the folder if it is missing).
3. In KWGT, select a text item > Font > the folder list now shows the Poppins files.

Use Bold for the title and total, SemiBold for shop names and amounts, Regular for grey text. If you skip
this, the default font works fine.

### Steps

1. Long-press the home screen > Widgets > KWGT > pick the 4x2 size and drop it on the home screen.
2. Tap the empty widget to open the editor.
3. Background tab: Type "Gradient" (or "Flat color" `#FFF8F1` if your version has no gradient), colours
   from the table, angle top to bottom. Root "Layer" tab: corner radius 22 if offered.
4. "+" > "Stack Layout", Type "Vertical", padding 14 (left/right 16). Put everything below inside it.
5. Header: "+" > "Stack Layout" Type "Horizontal". Inside it:
   - "+" > "Image". Bitmap > formula button (`f(x)`) > `https://www.boonbaby.in/brand/icon.png`.
     Width 22. KWGT downloads and caches it, so it still shows offline. Or save the image to the phone
     and pick it from the gallery.
   - "+" > "Text" `boon baby`, size 15, Bold, main text colour.
   - "+" > "Text" `$df("EEE, d MMM")$ · $wg("URL", json, ".updatedText")$`, size 11, grey,
     align right. Set the header stack to fill the width so it sits on the right.
6. Brand bars: "+" > "Stack Layout" Type "Horizontal", spacing 3. Inside it add three "Shape" items,
   Rectangle, width 16, height 3, corner 2, colours sky, berry, tangerine.
7. One row per shop: "+" > "Stack Layout" Type "Horizontal", fill width. Inside it:
   - "Shape" Circle, size 8, colour sky (`shops[0]`), berry (`shops[1]`), green `#8CC63F` (`shops[2]`).
   - "Text" shop name formula, size 13, SemiBold, main text colour.
   - "Text" `$wg("URL", json, ".shops[0].bills")$ bills`, size 11, grey.
   - "Text" net formula, size 14, SemiBold, main text colour, align right.
   Copy the row (long-press > Copy, then Paste) for shop 2 and change `[0]` to `[1]` and the dot colour.
8. Website row: same as a shop row, tangerine dot, label `Website`, sub text
   `$wg("URL", json, ".website.orders")$ orders`, value `$wg("URL", json, ".website.salesText")$`.
9. Total row: "Stack Layout" Horizontal, fill width, a little space above. Text `Total` size 14 Bold, and
   `$wg("URL", json, ".total.netText")$` size 20 Bold, berry, align right.
10. Tap to open ops, refresh rate and save: steps 6 to 8 of "Step by step" above.

## The key in the URL

KWGT cannot always send an `Authorization` header, so the key goes in the link (`?key=`). Anyone who sees
the link can read today's sales totals (nothing else). Do not share screenshots of the KWGT editor. If
the phone is lost, revoke the key in ops.
