// Boon Baby: today's sales per shop, as an iPhone home-screen widget (Scriptable app).
// Setup: see widgets/README.md. Paste the widget key from ops (Settings & security > Widget keys)
// into CONFIG.KEY below, or leave it empty and put the key in the widget's "Parameter" field.
// Supports the small, medium and large widget sizes.

const CONFIG = {
  KEY: "",
  // The ops app. The API is served on the same site, so the widget reads from it too.
  OPS_URL: "https://ops.boonbaby.in",
  // "auto" follows the phone's light/dark mode. "light" or "dark" forces one look.
  THEME: "auto",
  // false hides the website row. The total still includes website sales.
  SHOW_WEBSITE: true,
  // Minutes until iOS is asked to refresh the widget (iOS decides the exact time).
  REFRESH_MINUTES: 15,
  // Public logo mark. Downloaded once a week and kept on the phone for offline use.
  LOGO_URL: "https://www.boonbaby.in/brand/icon.png",
};

function pick(light, dark) {
  const l = new Color(light);
  const d = new Color(dark);
  if (CONFIG.THEME === "light") return l;
  if (CONFIG.THEME === "dark") return d;
  return Color.dynamic(l, d);
}

// Brand tokens from apps/shop/src/index.css.
const BRAND = { sky: "#00AEEF", berry: "#E6197E", tangerine: "#F26522", green: "#8CC63F" };

const COLORS = {
  bgTop: pick("#FFF8F1", "#252447"),
  bgBottom: pick("#FFFFFF", "#16152B"),
  text: pick("#16152B", "#FFFFFF"),
  muted: pick("#6E6C80", "#A9A8C2"),
  faint: pick("#B9B7C6", "#5C5B7A"),
  error: pick("#B42318", "#F97066"),
  sky: new Color(BRAND.sky),
  berry: new Color(BRAND.berry),
  tangerine: new Color(BRAND.tangerine),
};
// Dot colour per shop, in the API's shop order (oldest shop first).
const SHOP_DOTS = [COLORS.sky, COLORS.berry, new Color(BRAND.green)];

const key = (args.widgetParameter || CONFIG.KEY || "").trim();
const family = config.widgetFamily || "medium";

const fm = FileManager.local();
const cacheDir = fm.joinPath(fm.documentsDirectory(), "boonbaby-widget");
if (!fm.fileExists(cacheDir)) fm.createDirectory(cacheDir, true);
const LOGO_PATH = fm.joinPath(cacheDir, "logo.png");
const TODAY_PATH = fm.joinPath(cacheDir, "today.json");
const YESTERDAY_PATH = fm.joinPath(cacheDir, "yesterday.json");
const WEEK_MS = 7 * 24 * 60 * 60_000;

class KeyError extends Error {}

function readJSON(path) {
  try {
    return fm.fileExists(path) ? JSON.parse(fm.readString(path)) : null;
  } catch {
    return null;
  }
}

async function fetchSales(date) {
  const req = new Request(`${CONFIG.OPS_URL}/api/widget/today-sales${date ? `?date=${date}` : ""}`);
  req.headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  req.timeoutInterval = 15;
  const body = await req.loadJSON();
  const status = req.response && req.response.statusCode;
  if (status === 401) throw new KeyError("Widget key not valid. Create a new one in ops.");
  if (status !== 200 || !body || !Array.isArray(body.shops)) throw new Error("Can't reach server");
  return body;
}

async function loadLogo() {
  const cached = fm.fileExists(LOGO_PATH);
  if (cached && Date.now() - fm.modificationDate(LOGO_PATH).getTime() < WEEK_MS) return fm.readImage(LOGO_PATH);
  try {
    const req = new Request(CONFIG.LOGO_URL);
    req.timeoutInterval = 10;
    const img = await req.loadImage();
    if (req.response && req.response.statusCode === 200 && img) {
      fm.writeImage(LOGO_PATH, img);
      return img;
    }
  } catch {
    // Offline: fall through to the cached copy.
  }
  return cached ? fm.readImage(LOGO_PATH) : null;
}

// Yesterday's figures are final, so they are fetched once per day and only for the large widget.
async function loadYesterday(today) {
  const cached = readJSON(YESTERDAY_PATH);
  if (cached && cached.forDate === today.date) return cached.sales;
  try {
    const sales = await fetchSales("yesterday");
    fm.writeString(YESTERDAY_PATH, JSON.stringify({ forDate: today.date, sales }));
    return sales;
  } catch {
    return null;
  }
}

async function load() {
  if (!key) return { ok: false, message: "Add your widget key: see widgets/README.md" };
  try {
    const sales = await fetchSales();
    fm.writeString(TODAY_PATH, JSON.stringify(sales));
    const yesterday = family === "large" ? await loadYesterday(sales) : null;
    return { ok: true, sales, yesterday };
  } catch (err) {
    if (err instanceof KeyError) {
      // A revoked key must not keep showing figures.
      if (fm.fileExists(TODAY_PATH)) fm.remove(TODAY_PATH);
      if (fm.fileExists(YESTERDAY_PATH)) fm.remove(YESTERDAY_PATH);
      return { ok: false, message: err.message };
    }
    const cached = readJSON(TODAY_PATH);
    if (cached && Array.isArray(cached.shops)) return { ok: true, stale: true, sales: cached, yesterday: null };
    return { ok: false, message: "Can't reach server" };
  }
}

function localISODate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function shortDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

function addText(stack, text, font, color) {
  const t = stack.addText(String(text));
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function addDot(stack, color, size = 8) {
  const dot = stack.addStack();
  dot.size = new Size(size, size);
  dot.cornerRadius = size / 2;
  dot.backgroundColor = color;
}

// Three short bars in the logo dot colours.
function addBrandBar(widget, faded) {
  const bar = widget.addStack();
  bar.spacing = 3;
  for (const c of [COLORS.sky, COLORS.berry, COLORS.tangerine]) {
    const seg = bar.addStack();
    seg.size = new Size(16, 3);
    seg.cornerRadius = 1.5;
    seg.backgroundColor = faded ? COLORS.faint : c;
  }
}

function addHeader(widget, logo, title, right) {
  const header = widget.addStack();
  header.centerAlignContent();
  if (logo) {
    const img = header.addImage(logo);
    img.imageSize = new Size(16, 22);
    header.addSpacer(6);
  }
  addText(header, title, Font.boldRoundedSystemFont(15), COLORS.text);
  if (right) {
    header.addSpacer();
    addText(header, right, Font.mediumRoundedSystemFont(11), COLORS.muted);
  }
}

function addLine(widget, { dot, label, sub, value, stale, valueFont }) {
  const row = widget.addStack();
  row.centerAlignContent();
  addDot(row, stale ? COLORS.faint : dot);
  row.addSpacer(7);
  addText(row, label, Font.semiboldRoundedSystemFont(13), stale ? COLORS.muted : COLORS.text);
  if (sub) {
    row.addSpacer(5);
    addText(row, sub, Font.regularRoundedSystemFont(11), COLORS.muted);
  }
  row.addSpacer();
  addText(row, value, valueFont || Font.semiboldRoundedSystemFont(14), stale ? COLORS.muted : COLORS.text);
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function newWidget() {
  const widget = new ListWidget();
  const bg = new LinearGradient();
  bg.colors = [COLORS.bgTop, COLORS.bgBottom];
  bg.locations = [0, 1];
  widget.backgroundColor = COLORS.bgBottom;
  widget.backgroundGradient = bg;
  widget.url = CONFIG.OPS_URL;
  widget.setPadding(14, 16, 14, 16);
  widget.refreshAfterDate = new Date(Date.now() + CONFIG.REFRESH_MINUTES * 60_000);
  return widget;
}

function buildError(widget, logo, message) {
  addHeader(widget, logo, family === "small" ? "Today" : "boon baby");
  widget.addSpacer(6);
  addBrandBar(widget, true);
  widget.addSpacer(10);
  addText(widget, message, Font.semiboldRoundedSystemFont(13), COLORS.error).lineLimit = 3;
  widget.addSpacer();
  addText(widget, "Tap to open ops", Font.regularRoundedSystemFont(11), COLORS.muted);
}

function staleNote(sales) {
  return `Can't reach server · last ${sales.updatedText}`;
}

function buildSmall(widget, logo, sales, stale) {
  const isToday = sales.date === localISODate(new Date());
  addHeader(widget, logo, isToday ? "Today" : shortDate(sales.date));
  widget.addSpacer(6);
  addBrandBar(widget, stale);
  widget.addSpacer();
  addText(widget, "Net sales", Font.mediumRoundedSystemFont(11), COLORS.muted);
  const total = addText(widget, sales.total.netText, Font.boldRoundedSystemFont(28), stale ? COLORS.muted : COLORS.text);
  total.minimumScaleFactor = 0.4;
  widget.addSpacer();
  const foot = stale ? `offline · ${sales.updatedText}` : `updated ${sales.updatedText}`;
  addText(widget, foot, Font.regularRoundedSystemFont(10), stale ? COLORS.error : COLORS.muted);
}

function buildList(widget, logo, sales, stale, yesterday) {
  const large = family === "large";
  addHeader(widget, logo, "boon baby", `${shortDate(sales.date)} · ${sales.updatedText}`);
  widget.addSpacer(6);
  addBrandBar(widget, stale);
  widget.addSpacer(large ? 12 : 8);
  if (stale) {
    addText(widget, staleNote(sales), Font.mediumRoundedSystemFont(11), COLORS.error);
    widget.addSpacer(4);
  }

  const shops = sales.shops.slice(0, large ? 5 : stale ? 2 : 3);
  shops.forEach((shop, i) => {
    addLine(widget, {
      dot: SHOP_DOTS[i % SHOP_DOTS.length],
      label: shop.name,
      sub: large ? null : plural(shop.bills, "bill"),
      value: shop.netText,
      stale,
    });
    if (large) {
      widget.addSpacer(2);
      const sub = widget.addStack();
      sub.addSpacer(15);
      const returns = shop.returns > 0 ? ` · returns ${shop.returnsText}` : " · no returns";
      addText(sub, `${plural(shop.bills, "bill")} · sales ${shop.salesText}${returns}`, Font.regularRoundedSystemFont(11), COLORS.muted);
      widget.addSpacer(8);
    } else {
      widget.addSpacer(4);
    }
  });
  if (CONFIG.SHOW_WEBSITE) {
    addLine(widget, {
      dot: COLORS.tangerine,
      label: "Website",
      sub: plural(sales.website.orders, "order"),
      value: sales.website.salesText,
      stale,
    });
  }
  widget.addSpacer();

  const total = widget.addStack();
  total.centerAlignContent();
  addText(total, "Total", Font.boldRoundedSystemFont(14), stale ? COLORS.muted : COLORS.text);
  total.addSpacer();
  addText(total, sales.total.netText, Font.boldRoundedSystemFont(large ? 24 : 20), stale ? COLORS.muted : COLORS.berry);

  if (large && yesterday) {
    widget.addSpacer(4);
    const row = widget.addStack();
    addText(row, `Yesterday ${yesterday.total.netText}`, Font.regularRoundedSystemFont(11), COLORS.muted);
    row.addSpacer();
    if (yesterday.total.net > 0) {
      const pct = Math.round(((sales.total.net - yesterday.total.net) / yesterday.total.net) * 100);
      const up = pct >= 0;
      addText(row, `${up ? "▲" : "▼"} ${Math.abs(pct)}% vs yesterday`, Font.semiboldRoundedSystemFont(11), up ? COLORS.sky : COLORS.tangerine);
    }
  }
}

function buildWidget(data, logo) {
  const widget = newWidget();
  if (!data.ok) buildError(widget, logo, data.message);
  else if (family === "small") buildSmall(widget, logo, data.sales, data.stale);
  else buildList(widget, logo, data.sales, data.stale, data.yesterday);
  return widget;
}

const [data, logo] = await Promise.all([load(), loadLogo()]);
const widget = buildWidget(data, logo);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (family === "small") {
  await widget.presentSmall();
} else if (family === "large") {
  await widget.presentLarge();
} else {
  await widget.presentMedium();
}
Script.complete();
