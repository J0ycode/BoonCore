import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient, type MarketingChannel, type MarketingItemType } from "../src/generated/prisma/client.js";
import { storeImage } from "../src/lib/images.js";
import { downloadName } from "../src/modules/marketing/service.js";

config({ path: "../../.env", quiet: true });

// Usage (API container or apps/api): npx tsx prisma/seed-marketing.ts [image.png ...]
// Adds the "Website launch — 15 Dec" campaign and its items. Safe to re-run: the campaign is found by name, items by
// title within it, images by file name, and nothing that already exists is changed (staff edits are kept).
// Images given on the command line go through the normal upload pipeline and are attached to the "Launch day" post
// when that post is first created.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const NAME = "Website launch — 15 Dec";
const GIVEAWAY = "Win a newborn hamper worth ₹3,000 — follow @boonbaby, tag 2 mum friends, share to Story";

const plan = `**Hook:** "Kerala's softest baby store is coming online. 15 December."

## Phase 1 — Teaser (26 Nov – 1 Dec)
- Mystery Reels: fabric, socks, baby hands. Text: "Something soft is coming… 10.12".
- Giveaway: "${GIVEAWAY}".
- In-store counter card and receipt note: "Shop us online from 15 Dec".

## Phase 2 — Reveal + early list (2 – 7 Dec)
- WhatsApp early list: "Join our WhatsApp early list and get the launch code first" (wa.me link).
- One category a day: newborn, rompers, maternity, essentials.
- Phone screen-recording Reel of the website: "Ordering opens 15 Dec".
- 7 Dec: announce the giveaway winner.

## Phase 3 — Countdown + launch (13 – 15 Dec)
- Countdown Stories and WhatsApp Status: 3-2-1.
- 14 Dec evening: send the early list the code **BOONFIRST** = 10% off the first order, valid 15–22 Dec. Set it up in Admin → Coupons as first-order-only.
- 15 Dec: launch video, WhatsApp broadcast, Google posts for both shops, Story reposts all day.

## Ongoing rhythm
- Instagram + Facebook: 4 posts and 3 Reels a week, Stories daily.
- WhatsApp: 1 broadcast a week, Status daily.
- Google Business Profile: 1 post a week per shop; ask happy customers for reviews.
- No paid ads yet.`;

type Seed = {
  type: MarketingItemType;
  title: string;
  channels: MarketingChannel[];
  scheduledFor?: string;
  body: string;
  bodyMl?: string;
  hashtags?: string;
  withImages?: boolean;
};

const social: MarketingChannel[] = ["INSTAGRAM", "FACEBOOK"];
const items: Seed[] = [
  { type: "PLAN", title: "Pre-launch plan", channels: ["ALL"], scheduledFor: "2026-11-26", body: plan },
  {
    type: "VIDEO_SCRIPT",
    title: "Teaser (8 s, vertical)",
    channels: social,
    scheduledFor: "2026-11-26",
    body: `- Soft music.\n- Slow macro shots: cotton, folding a romper, tiny socks.\n- Text: "Something soft is coming · 10.12".\n- End on the Boon Baby logo.`,
    bodyMl: "മൃദുവായ തുടക്കങ്ങൾ… ഡിസംബർ 10 മുതൽ ഓൺലൈനായി",
  },
  {
    type: "VIDEO_SCRIPT",
    title: "Brand story (30 s)",
    channels: social,
    scheduledFor: "2026-12-02",
    body: `1. Mother dressing her baby. VO: "Every little one deserves softness."\n2. The shop shelves.\n3. The website on a phone. VO: "Now from our shop to your home, anywhere in Kerala."\n4. End card: "boonbaby.in · Free delivery over ₹1,999 · 15 December".`,
  },
  {
    type: "VIDEO_SCRIPT",
    title: "Launch day (15 s)",
    channels: social,
    scheduledFor: "2026-12-15",
    body: `1. Fast product cuts.\n2. "We're LIVE 🎉"\n3. "Use BOONFIRST for 10% off"\n4. "boonbaby.in"`,
  },
  {
    type: "POST",
    title: "Teaser post",
    channels: social,
    scheduledFor: "2026-11-26",
    body: "Something soft is coming… 🤍 10.12",
    bodyMl: "മൃദുവായ ഒന്ന് വരുന്നു… 10.12",
    hashtags: "#BoonBaby",
  },
  { type: "POST", title: "Giveaway", channels: social, scheduledFor: "2026-11-28", body: GIVEAWAY, hashtags: "#BoonBaby" },
  {
    type: "WHATSAPP",
    title: "Early list launch code",
    channels: ["WHATSAPP"],
    scheduledFor: "2026-12-14",
    body: "Hi from Boon Baby 👋 You're on our early list! Your launch code BOONFIRST gives 10% off your first order. Ordering opens tomorrow, 15 Dec, on boonbaby.in. Free delivery across Kerala over ₹1,999 🚚",
  },
  {
    type: "POST",
    title: "Launch day",
    channels: social,
    scheduledFor: "2026-12-15",
    body: "We're live! 🎉 Shop rompers, swaddles, maternity wear and daily essentials on boonbaby.in. Use BOONFIRST for 10% off your first order · Free delivery over ₹1,999",
    hashtags: "#BoonBaby #BabyClothingKerala #NewbornEssentials #KeralaMoms #MaternityWear",
    withImages: true,
  },
  {
    type: "GOOGLE_POST",
    title: "Launch (both shops)",
    channels: ["GOOGLE"],
    scheduledFor: "2026-12-15",
    body: "Now online: shop Boon Baby at boonbaby.in — free delivery over ₹1,999.",
  },
];

async function seedAssets(files: string[]) {
  const ids: number[] = [];
  for (const file of files) {
    const fileName = downloadName(path.basename(file), ".jpg");
    const stem = fileName.slice(0, -path.extname(fileName).length);
    const existing = await prisma.marketingAsset.findFirst({ where: { fileName: { startsWith: `${stem}.` } } });
    if (existing) {
      console.log(`image ${file}: already there (#${existing.id})`);
      ids.push(existing.id);
      continue;
    }
    const stored = await storeImage(await readFile(file));
    const asset = await prisma.marketingAsset.create({
      data: { url: stored.url, fileName: downloadName(path.basename(file), stored.url), width: stored.width, height: stored.height },
    });
    console.log(`image ${file}: added (#${asset.id})`);
    ids.push(asset.id);
  }
  return ids;
}

async function main() {
  const assetIds = await seedAssets(process.argv.slice(2));

  // Also finds the campaign under its pre-move name ("10 Dec"), so re-running after the date change adds no duplicate.
  let campaign = await prisma.marketingCampaign.findFirst({ where: { name: { in: [NAME, "Website launch — 10 Dec"] } } });
  if (!campaign) {
    campaign = await prisma.marketingCampaign.create({
      data: {
        name: NAME,
        startDate: day("2026-11-26"),
        endDate: day("2026-12-15"),
        goal: "Website orders from launch day; build awareness and a WhatsApp early list before it",
        notes: "Malayalam (ML) text in the teaser script and teaser post **needs a native-speaker check** before posting.",
        status: "ACTIVE",
      },
    });
    console.log(`campaign: added (#${campaign.id})`);
  } else {
    console.log(`campaign: already there (#${campaign.id})`);
  }

  for (const s of items) {
    const existing = await prisma.marketingItem.findFirst({ where: { campaignId: campaign.id, title: s.title }, select: { id: true } });
    if (existing) {
      console.log(`item "${s.title}": already there`);
      continue;
    }
    await prisma.marketingItem.create({
      data: {
        campaignId: campaign.id,
        type: s.type,
        title: s.title,
        channels: s.channels,
        scheduledFor: s.scheduledFor ? day(s.scheduledFor) : null,
        body: s.body,
        bodyMl: s.bodyMl ?? null,
        hashtags: s.hashtags ?? null,
        assetIds: s.withImages ? assetIds : [],
      },
    });
    console.log(`item "${s.title}": added`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
