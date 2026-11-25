// Boon Baby: today's sales per shop, as an iPhone home-screen widget (Scriptable app).
// Setup: see widgets/README.md. Paste the widget key from ops (Settings & security > Widget keys)
// into CONFIG.KEY below, or leave it empty and put the key in the widget's "Parameter" field.
// Supports the small and medium widget sizes.

const CONFIG = {
  KEY: "",
  // The ops app. The API is served on the same site, so the widget reads from it too.
  OPS_URL: "https://ops.boonbaby.in",
  // Minutes until iOS is asked to refresh the widget (iOS decides the exact time).
  REFRESH_MINUTES: 15,
};

const COLORS = {
  background: Color.dynamic(new Color("#FFF8F1"), new Color("#1C1B22")),
  text: Color.dynamic(new Color("#2B2A33"), new Color("#F4F1EC")),
  muted: Color.dynamic(new Color("#77727F"), new Color("#A9A4B2")),
  accent: Color.dynamic(new Color("#E2768C"), new Color("#F29BAE")),
  error: Color.dynamic(new Color("#B42318"), new Color("#F97066")),
};

const key = (args.widgetParameter || CONFIG.KEY || "").trim();
const family = config.widgetFamily || "medium";

async function fetchSales() {
  const req = new Request(`${CONFIG.OPS_URL}/api/widget/today-sales`);
  req.headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  req.timeoutInterval = 15;
  const body = await req.loadJSON();
  const status = req.response && req.response.statusCode;
  if (status === 401) throw new Error("Widget key not valid. Create a new one in ops.");
  if (status !== 200 || !body || !Array.isArray(body.shops)) throw new Error("Can't reach server");
  return body;
}

function addText(stack, text, font, color) {
  const t = stack.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

function addRow(widget, label, value, small) {
  const row = widget.addStack();
  row.centerAlignContent();
  addText(row, label, Font.mediumSystemFont(small ? 12 : 13), COLORS.muted);
  row.addSpacer();
  addText(row, value, Font.semiboldSystemFont(small ? 13 : 14), COLORS.text);
}

function buildWidget(data) {
  const small = family === "small";
  const widget = new ListWidget();
  widget.backgroundColor = COLORS.background;
  widget.url = CONFIG.OPS_URL;
  widget.setPadding(12, 14, 12, 14);
  widget.refreshAfterDate = new Date(Date.now() + CONFIG.REFRESH_MINUTES * 60_000);

  const header = widget.addStack();
  header.centerAlignContent();
  addText(header, "Today", Font.boldSystemFont(small ? 15 : 16), COLORS.accent);
  if (!small) {
    header.addSpacer();
    addText(header, "Boon Baby", Font.mediumSystemFont(12), COLORS.muted);
  }
  widget.addSpacer(small ? 6 : 8);

  if (!data.ok) {
    addText(widget, data.message, Font.mediumSystemFont(13), COLORS.error).lineLimit = 3;
    widget.addSpacer();
    addText(widget, "Tap to open ops", Font.systemFont(11), COLORS.muted);
    return widget;
  }

  const { sales } = data;
  const shops = small ? sales.shops.slice(0, 3) : sales.shops;
  for (const shop of shops) {
    addRow(widget, shop.name, shop.netText, small);
    widget.addSpacer(3);
  }
  if (!small) {
    addRow(widget, `Website (${sales.website.orders})`, sales.website.salesText, small);
    widget.addSpacer(3);
  }
  widget.addSpacer();

  const total = widget.addStack();
  total.centerAlignContent();
  addText(total, "Total", Font.boldSystemFont(small ? 13 : 14), COLORS.text);
  total.addSpacer();
  addText(total, sales.total.netText, Font.boldSystemFont(small ? 16 : 18), COLORS.accent);
  widget.addSpacer(2);
  addText(widget, `updated ${sales.updatedText}`, Font.systemFont(10), COLORS.muted);
  return widget;
}

async function load() {
  if (!key) return { ok: false, message: "Add your widget key: see widgets/README.md" };
  try {
    return { ok: true, sales: await fetchSales() };
  } catch (err) {
    const message = err && err.message && err.message.startsWith("Widget key") ? err.message : "Can't reach server";
    return { ok: false, message };
  }
}

const widget = buildWidget(await load());
if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (family === "small") {
  await widget.presentSmall();
} else {
  await widget.presentMedium();
}
Script.complete();
