import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { PrismaClient, type AgeBand, type Gender, type MessageTemplateKey } from "../src/generated/prisma/client.js";
import { backfillBarcodes } from "../src/lib/barcode.js";
import { DEFAULT_TEMPLATES } from "../src/modules/admin-settings/templates.js";
import { defaultPages } from "../src/modules/cms/defaults.js";

config({ path: "../../.env" });

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const tree: { name: string; slug: string; children: [string, string][] }[] = [
  {
    name: "Baby Clothing",
    slug: "baby-clothing",
    children: [
      ["Rompers & Onesies", "rompers-onesies"],
      ["Sets & Co-ords", "sets-co-ords"],
      ["Tops & T-shirts", "tops-t-shirts"],
      ["Bottoms", "bottoms"],
      ["Frocks & Dresses", "frocks-dresses"],
      ["Sleepwear", "sleepwear"],
    ],
  },
  {
    name: "Baby Accessories",
    slug: "baby-accessories",
    children: [
      ["Caps & Mittens", "caps-mittens"],
      ["Socks & Booties", "socks-booties"],
      ["Bibs", "bibs"],
      ["Blankets & Swaddles", "blankets-swaddles"],
      ["Toys", "toys"],
    ],
  },
  {
    name: "Maternity Wear & Accessories",
    slug: "maternity",
    children: [
      ["Maternity Wear", "maternity-wear"],
      ["Nursing Wear", "nursing-wear"],
      ["Maternity Accessories", "maternity-accessories"],
    ],
  },
  {
    name: "Daily Essentials",
    slug: "daily-essentials",
    children: [
      ["Diapers & Wipes", "diapers-wipes"],
      ["Bath & Skincare", "bath-skincare"],
      ["Feeding", "feeding"],
      ["Health & Safety", "health-safety"],
    ],
  },
];

const babySizes: [string, AgeBand][] = [
  ["0-3 M", "M0_3"],
  ["3-6 M", "M3_6"],
  ["6-12 M", "M6_12"],
  ["12-24 M", "M12_24"],
];
const toddlerSizes: [string, AgeBand][] = [
  ["6-12 M", "M6_12"],
  ["12-24 M", "M12_24"],
  ["2-3 Y", "Y2_4"],
  ["3-4 Y", "Y2_4"],
];
const momSizes: [string, AgeBand][] = [
  ["S", "MOM"],
  ["M", "MOM"],
  ["L", "MOM"],
  ["XL", "MOM"],
];

type Seed = {
  name: string;
  category: string;
  gender?: Gender;
  mrp: number;
  off: number;
  sizes: [string, AgeBand | null][];
  collections: string[];
  description: string;
};

const oneSize = (band: AgeBand | null): [string, AgeBand | null][] => [["One Size", band]];

const products: Seed[] = [
  { name: "Organic Cotton Envelope Romper", category: "rompers-onesies", mrp: 799, off: 20, sizes: babySizes, collections: ["new-arrivals", "trending"], description: "Soft organic cotton romper with envelope neck for easy changes. Snap buttons at the leg." },
  { name: "Printed Onesie Pack of 3", category: "rompers-onesies", mrp: 1199, off: 25, sizes: babySizes, collections: ["trending", "sale"], description: "Three short-sleeve onesies in pastel prints. Breathable cotton, gentle on newborn skin." },
  { name: "Ribbed Full Sleeve Romper", category: "rompers-onesies", gender: "GIRL", mrp: 899, off: 0, sizes: babySizes, collections: ["new-arrivals"], description: "Ribbed cotton romper with frill shoulders and front snaps." },
  { name: "Dino Print T-shirt & Shorts Set", category: "sets-co-ords", gender: "BOY", mrp: 999, off: 30, sizes: toddlerSizes, collections: ["sale", "trending"], description: "Two-piece cotton set with a playful dino print and elastic-waist shorts." },
  { name: "Muslin Kurta Pyjama Set", category: "sets-co-ords", gender: "BOY", mrp: 1299, off: 10, sizes: toddlerSizes, collections: ["new-arrivals"], description: "Breathable muslin kurta with matching pyjama. Perfect for festive days." },
  { name: "Floral Co-ord Set", category: "sets-co-ords", gender: "GIRL", mrp: 1099, off: 15, sizes: toddlerSizes, collections: ["trending"], description: "Floral top with matching bottoms in soft cotton jersey." },
  { name: "Basic Crew Neck Tee Pack of 2", category: "tops-t-shirts", mrp: 699, off: 0, sizes: toddlerSizes, collections: ["new-arrivals"], description: "Everyday crew neck tees in solid pastels." },
  { name: "Knit Jogger Pants", category: "bottoms", mrp: 599, off: 20, sizes: toddlerSizes, collections: ["sale"], description: "Stretchy jogger pants with soft rib cuffs." },
  { name: "Smocked Cotton Frock", category: "frocks-dresses", gender: "GIRL", mrp: 1399, off: 20, sizes: toddlerSizes, collections: ["trending", "new-arrivals"], description: "Hand-smocked cotton frock with puff sleeves." },
  { name: "Bamboo Sleepsuit", category: "sleepwear", mrp: 1199, off: 0, sizes: babySizes, collections: ["new-arrivals"], description: "Bamboo fabric sleepsuit with two-way zip and fold-over mitts." },
  { name: "Night Suit Set Moon & Stars", category: "sleepwear", mrp: 899, off: 25, sizes: toddlerSizes, collections: ["sale"], description: "Full-sleeve top and pyjama with a moon and stars print." },
  { name: "Cotton Cap & Mitten Set", category: "caps-mittens", mrp: 349, off: 0, sizes: oneSize("NEWBORN"), collections: ["trending"], description: "Newborn cap and mittens to keep tiny hands and head warm." },
  { name: "Anti-Skid Socks Pack of 3", category: "socks-booties", mrp: 399, off: 15, sizes: [["0-6 M", "M3_6"], ["6-12 M", "M6_12"], ["12-24 M", "M12_24"]], collections: ["sale"], description: "Cotton socks with anti-skid grip for crawlers and early walkers." },
  { name: "Waterproof Bibs Pack of 4", category: "bibs", mrp: 499, off: 10, sizes: oneSize(null), collections: ["trending"], description: "Soft absorbent bibs with a waterproof backing and snap closure." },
  { name: "Muslin Swaddle Wrap Set of 2", category: "blankets-swaddles", mrp: 1299, off: 20, sizes: oneSize("NEWBORN"), collections: ["trending", "new-arrivals"], description: "Large breathable muslin swaddles, 100 x 100 cm. Gets softer with every wash." },
  { name: "Hooded Baby Towel Blanket", category: "blankets-swaddles", mrp: 899, off: 0, sizes: oneSize(null), collections: ["new-arrivals"], description: "Plush hooded blanket that doubles as a bath towel." },
  { name: "Soft Rattle Toy Set", category: "toys", mrp: 599, off: 15, sizes: oneSize("M3_6"), collections: ["trending"], description: "Set of three soft rattles with gentle sounds and textures." },
  { name: "Maternity Maxi Dress", category: "maternity-wear", mrp: 1799, off: 20, sizes: momSizes, collections: ["new-arrivals"], description: "Flowy maxi dress with an adjustable waist tie for every trimester." },
  { name: "Feeding Kurti with Zips", category: "nursing-wear", mrp: 1499, off: 10, sizes: momSizes, collections: ["trending"], description: "Cotton kurti with concealed nursing zips on both sides." },
  { name: "Maternity Support Belt", category: "maternity-accessories", mrp: 999, off: 0, sizes: [["S/M", "MOM"], ["L/XL", "MOM"]], collections: [], description: "Adjustable belly support belt to ease back strain." },
  { name: "Premium Diaper Pants (M, 54 pcs)", category: "diapers-wipes", mrp: 1299, off: 15, sizes: [["Pack of 54", null]], collections: ["sale", "trending"], description: "Up to 12 hours of dryness with a soft, stretchy waistband." },
  { name: "Water Wipes Pack of 3", category: "diapers-wipes", mrp: 549, off: 10, sizes: [["3 x 72 wipes", null]], collections: ["trending"], description: "99% water wipes, fragrance free and safe for newborn skin." },
  { name: "Gentle Baby Wash & Shampoo 200 ml", category: "bath-skincare", mrp: 399, off: 0, sizes: oneSize(null), collections: ["new-arrivals"], description: "Tear-free, mild cleanser for hair and body." },
  { name: "Baby Massage Oil 100 ml", category: "bath-skincare", mrp: 299, off: 0, sizes: oneSize(null), collections: [], description: "Light, non-sticky massage oil with natural oils." },
  { name: "Silicone Feeding Set", category: "feeding", mrp: 1099, off: 20, sizes: oneSize("M6_12"), collections: ["sale", "new-arrivals"], description: "Suction plate, bowl, spoon and bib. BPA free and dishwasher safe." },
  { name: "Anti-Colic Feeding Bottle 250 ml", category: "feeding", mrp: 699, off: 10, sizes: oneSize(null), collections: ["trending"], description: "Anti-colic vent system and soft silicone nipple." },
  { name: "Digital Baby Thermometer", category: "health-safety", mrp: 499, off: 0, sizes: oneSize(null), collections: [], description: "Fast, flexible-tip digital thermometer with fever alert." },
];

const tints = ["sky", "leaf", "berry", "tangerine", "indigo"];

function slugify(s: string) {
  return s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function main() {
  // SEED_MODE=base (production): only categories, collections, the MAIN and WEB locations and message templates.
  // It never deletes anything and is safe to re-run. The default mode resets the catalogue to demo data.
  const baseOnly = process.env.SEED_MODE === "base";
  if (!baseOnly) await prisma.$transaction([
    // Ledger and transfer rows reference variants with ON DELETE RESTRICT, so the catalogue reset clears them first.
    prisma.stockMovement.deleteMany(),
    prisma.stockTransfer.deleteMany(),
    prisma.productImage.deleteMany(),
    prisma.productVariant.deleteMany(),
    prisma.product.deleteMany(),
    prisma.collection.deleteMany(),
    prisma.category.deleteMany({ where: { parentId: { not: null } } }),
    prisma.category.deleteMany(),
  ]);

  // Also created by the inventory and website stock migrations; upserted so a fresh DB seeded before that data exists still works.
  const main = await prisma.location.upsert({
    where: { code: "MAIN" },
    create: { name: "Main Store Room", code: "MAIN", type: "WAREHOUSE" },
    update: {},
  });
  // Kept for old orders and movements; the website now sells pooled stock from the physical locations.
  await prisma.location.upsert({
    where: { code: "WEB" },
    create: { name: "Website", code: "WEB", type: "ONLINE", active: false },
    update: {},
  });

  const categoryIds = new Map<string, number>();
  for (const [i, top] of tree.entries()) {
    const parent = await prisma.category.upsert({
      where: { slug: top.slug },
      create: { name: top.name, slug: top.slug, sortOrder: i },
      update: {},
    });
    categoryIds.set(top.slug, parent.id);
    for (const [j, [name, slug]] of top.children.entries()) {
      const child = await prisma.category.upsert({
        where: { slug },
        create: { name, slug, sortOrder: j, parentId: parent.id },
        update: {},
      });
      categoryIds.set(slug, child.id);
    }
  }

  // Demo data mirrors the store tree into the website tree (4 mains from migration 20261205150000) and files each
  // seeded product under the matching website category, so they appear on the shop's category pages.
  const webCategoryFor = new Map<string, number>();
  if (!baseOnly) {
    const webMain: Record<string, string> = { maternity: "maternity-wear-and-accessories" };
    for (const top of tree) {
      const main = await prisma.webCategory.findUniqueOrThrow({ where: { slug: webMain[top.slug] ?? top.slug } });
      webCategoryFor.set(top.slug, main.id);
      for (const [j, [name, slug]] of top.children.entries()) {
        const sub = await prisma.webCategory.upsert({
          where: { slug },
          create: { name, slug, sortOrder: j + 1, parentId: main.id },
          update: {},
        });
        webCategoryFor.set(slug, sub.id);
      }
    }
  }

  const collections = [
    ["New Arrivals", "new-arrivals"],
    ["Trending Now", "trending"],
    ["Sale", "sale"],
  ];
  for (const [i, [name, slug]] of collections.entries()) {
    await prisma.collection.upsert({ where: { slug }, create: { name, slug, sortOrder: i }, update: {} });
  }

  for (const [i, p] of (baseOnly ? [] : products).entries()) {
    const slug = slugify(p.name);
    const mrp = p.mrp * 100;
    const price = Math.round((p.mrp * (100 - p.off)) / 100) * 100;
    const skuBase = `BB-${String(i + 1).padStart(4, "0")}`;
    const images = [0, 1, 2].map((n) => ({
      url: `/products/placeholder-${tints[(i + n) % tints.length]}.svg`,
      alt: `${p.name} view ${n + 1}`,
      sortOrder: n,
    }));
    const created = await prisma.product.create({
      select: { variants: { select: { id: true, stock: true } } },
      data: {
        name: p.name,
        slug,
        description: p.description,
        gender: p.gender ?? "UNISEX",
        websiteStatus: "LIVE",
        price,
        mrp,
        categoryId: categoryIds.get(p.category)!,
        websiteCategoryId: webCategoryFor.get(p.category) ?? null,
        collections: { connect: p.collections.map((c) => ({ slug: c })) },
        images: { create: images },
        variants: {
          create: p.sizes.map(([label, ageBand], n) => ({
            sku: `${skuBase}-${n + 1}`,
            label,
            ageBand,
            mrp,
            price,
            stock: n === p.sizes.length - 1 && i % 4 === 0 ? 0 : 10 + ((i * 7 + n * 3) % 30),
            sortOrder: n,
          })),
        },
      },
    });
    // ProductVariant.stock is the pooled website quantity: MAIN stock minus the default reserve of 2 kept for the shops.
    const RESERVE = 2;
    await prisma.inventoryLevel.createMany({
      data: created.variants.map((v) => ({ variantId: v.id, locationId: main.id, quantity: v.stock > 0 ? v.stock + RESERVE : 0 })),
    });
    await prisma.stockMovement.createMany({
      data: created.variants
        .filter((v) => v.stock > 0)
        .map((v) => ({ variantId: v.id, locationId: main.id, delta: v.stock + RESERVE, reason: "ADJUST" as const, note: "Demo seed" })),
    });
  }

  // Seeded sizes get generated in-store EAN-13 barcodes, the same as sizes added in the store system.
  await backfillBarcodes(prisma);

  // Upserted so re-seeding keeps usage counts on existing coupons.
  const coupons = [
    { code: "WELCOME10", type: "PERCENT", value: 10, minSubtotal: 49_900, maxDiscount: 30_000 },
    { code: "FLAT100", type: "FLAT", value: 10_000, minSubtotal: 99_900, maxDiscount: null },
    { code: "BOON15", type: "PERCENT", value: 15, minSubtotal: 249_900, maxDiscount: 75_000, usageLimit: 500 },
  ] as const;
  for (const c of baseOnly ? [] : coupons) {
    await prisma.coupon.upsert({ where: { code: c.code }, create: c, update: {} });
  }

  // update: {} keeps templates staff have edited.
  for (const [key, body] of Object.entries(DEFAULT_TEMPLATES) as [MessageTemplateKey, string][]) {
    await prisma.messageTemplate.upsert({ where: { key }, create: { key, body }, update: {} });
  }

  // Starter CMS pages; update: {} keeps the owner's edits.
  for (const page of defaultPages()) {
    await prisma.cmsPage.upsert({ where: { slug: page.slug }, create: page, update: {} });
  }

  console.log(
    baseOnly
      ? `Seeded base data: ${categoryIds.size} categories, ${collections.length} collections, message templates.`
      : `Seeded ${categoryIds.size} categories, ${collections.length} collections, ${products.length} products, ${coupons.length} coupons.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
