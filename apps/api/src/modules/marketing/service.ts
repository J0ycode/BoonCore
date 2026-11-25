import path from "node:path";
import type { MarketingAsset, MarketingCampaign, MarketingItem, Prisma } from "../../generated/prisma/client.js";
import { uploadDir } from "../../lib/config.js";
import { removeImageFiles, storeImage } from "../../lib/images.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import type { CampaignBody, ItemBody, ItemListQuery } from "./schema.js";

/** @db.Date columns hold the IST calendar day as UTC midnight. */
const toDay = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const fromDay = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------- Assets

const assetDto = (a: MarketingAsset) => ({ id: a.id, url: a.url, fileName: a.fileName, width: a.width, height: a.height, createdAt: a.createdAt });
export type AssetDto = ReturnType<typeof assetDto>;

/** A safe download name: the uploaded name's stem (letters, digits, - and _) with the stored file's real extension. */
export function downloadName(originalName: string | undefined, url: string) {
  const ext = path.extname(url);
  const stem = path
    .basename(originalName ?? "", path.extname(originalName ?? ""))
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${stem || "boon-baby"}${ext}`;
}

export async function listAssets() {
  return (await prisma.marketingAsset.findMany({ orderBy: { createdAt: "desc" } })).map(assetDto);
}

export async function createAsset(buffer: Buffer | undefined, originalName: string | undefined, createdById: number | null) {
  if (!buffer) throw new HttpError(400, "Choose an image to upload");
  const stored = await storeImage(buffer);
  const asset = await prisma.marketingAsset.create({
    data: { url: stored.url, fileName: downloadName(originalName, stored.url), width: stored.width, height: stored.height, createdById },
  });
  return assetDto(asset);
}

async function assetOr404(id: number) {
  const asset = await prisma.marketingAsset.findUnique({ where: { id } });
  if (!asset) throw new HttpError(404, "Image not found");
  return asset;
}

/** Absolute path and download name of an asset's stored file. */
export async function assetFile(id: number) {
  const asset = await assetOr404(id);
  return { file: path.join(uploadDir(), path.basename(asset.url)), fileName: asset.fileName };
}

/** Removes the image from every item that uses it, then deletes its files. */
export async function deleteAsset(id: number) {
  const asset = await assetOr404(id);
  await prisma.$transaction(async (tx) => {
    const users = await tx.marketingItem.findMany({ where: { assetIds: { has: id } }, select: { id: true, assetIds: true } });
    for (const item of users) {
      await tx.marketingItem.update({ where: { id: item.id }, data: { assetIds: item.assetIds.filter((a) => a !== id) } });
    }
    await tx.marketingAsset.delete({ where: { id } });
  });
  await removeImageFiles(asset.url);
}

// ---------------------------------------------------------------- Items

type ItemWithCampaign = MarketingItem & { campaign: Pick<MarketingCampaign, "id" | "name"> | null };

async function itemDtos(items: ItemWithCampaign[]) {
  const ids = [...new Set(items.flatMap((i) => i.assetIds))];
  const assets = ids.length ? await prisma.marketingAsset.findMany({ where: { id: { in: ids } } }) : [];
  const byId = new Map(assets.map((a) => [a.id, assetDto(a)]));
  return items.map((i) => ({
    id: i.id,
    campaignId: i.campaignId,
    campaignName: i.campaign?.name ?? null,
    type: i.type,
    title: i.title,
    channels: i.channels,
    scheduledFor: i.scheduledFor ? fromDay(i.scheduledFor) : null,
    body: i.body,
    bodyMl: i.bodyMl,
    hashtags: i.hashtags,
    status: i.status,
    postedAt: i.postedAt,
    assets: i.assetIds.map((a) => byId.get(a)).filter((a): a is AssetDto => !!a),
    createdById: i.createdById,
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  }));
}

const withCampaign = { campaign: { select: { id: true, name: true } } } as const;
/** Dated items first, by day; undated ideas after. */
const itemOrder: Prisma.MarketingItemOrderByWithRelationInput[] = [{ scheduledFor: { sort: "asc", nulls: "last" } }, { id: "asc" }];

export async function listItems(query: ItemListQuery) {
  const where: Prisma.MarketingItemWhereInput = {
    campaignId: query.campaignId === "none" ? null : query.campaignId,
    type: query.type,
    status: query.status,
    channels: query.channel ? { has: query.channel } : undefined,
    scheduledFor: query.from || query.to ? { gte: query.from ? toDay(query.from) : undefined, lte: query.to ? toDay(query.to) : undefined } : undefined,
  };
  const items = await prisma.marketingItem.findMany({ where, include: withCampaign, orderBy: itemOrder, take: 500 });
  return itemDtos(items);
}

export async function getItem(id: number) {
  const item = await prisma.marketingItem.findUnique({ where: { id }, include: withCampaign });
  if (!item) throw new HttpError(404, "Item not found");
  return (await itemDtos([item]))[0];
}

async function checkRefs(body: ItemBody) {
  if (body.campaignId && !(await prisma.marketingCampaign.findUnique({ where: { id: body.campaignId }, select: { id: true } }))) {
    throw new HttpError(400, "That campaign does not exist");
  }
  const ids = [...new Set(body.assetIds)];
  if (ids.length && (await prisma.marketingAsset.count({ where: { id: { in: ids } } })) !== ids.length) {
    throw new HttpError(400, "One of the images no longer exists");
  }
  return ids;
}

/** Row data from a body. Moving to POSTED stamps postedAt (kept if already posted); leaving POSTED clears it. */
function itemData(body: ItemBody, assetIds: number[], before?: MarketingItem) {
  return {
    campaignId: body.campaignId,
    type: body.type,
    title: body.title,
    channels: body.channels,
    scheduledFor: body.scheduledFor ? toDay(body.scheduledFor) : null,
    body: body.body,
    bodyMl: body.bodyMl,
    hashtags: body.hashtags,
    status: body.status,
    postedAt: body.status === "POSTED" ? (before?.postedAt ?? new Date()) : null,
    assetIds,
  };
}

export async function createItem(body: ItemBody, createdById: number | null) {
  const assetIds = await checkRefs(body);
  const item = await prisma.marketingItem.create({ data: { ...itemData(body, assetIds), createdById } });
  return getItem(item.id);
}

/** Names of the fields that differ, for the audit log (never values). */
function changedFields(before: MarketingItem, after: ReturnType<typeof itemData>) {
  return (Object.keys(after) as (keyof typeof after)[]).filter((k) => {
    const a = before[k];
    const b = after[k];
    if (Array.isArray(a) && Array.isArray(b)) return a.join() !== b.join();
    return a instanceof Date || b instanceof Date ? a?.valueOf() !== b?.valueOf() : a !== b;
  });
}

export async function updateItem(id: number, body: ItemBody) {
  const before = await prisma.marketingItem.findUnique({ where: { id } });
  if (!before) throw new HttpError(404, "Item not found");
  const data = itemData(body, await checkRefs(body), before);
  await prisma.marketingItem.update({ where: { id }, data });
  return { item: await getItem(id), fields: changedFields(before, data) };
}

export async function markPosted(id: number) {
  const before = await prisma.marketingItem.findUnique({ where: { id }, select: { postedAt: true } });
  if (!before) throw new HttpError(404, "Item not found");
  await prisma.marketingItem.update({ where: { id }, data: { status: "POSTED", postedAt: before.postedAt ?? new Date() } });
  return getItem(id);
}

export async function deleteItem(id: number) {
  const { count } = await prisma.marketingItem.deleteMany({ where: { id } });
  if (count === 0) throw new HttpError(404, "Item not found");
}

// ---------------------------------------------------------------- Campaigns

const campaignDto = (c: MarketingCampaign) => ({
  id: c.id,
  name: c.name,
  startDate: fromDay(c.startDate),
  endDate: fromDay(c.endDate),
  goal: c.goal,
  notes: c.notes,
  status: c.status,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

const campaignData = (b: CampaignBody) => ({
  name: b.name,
  startDate: toDay(b.startDate),
  endDate: toDay(b.endDate),
  goal: b.goal,
  notes: b.notes,
  status: b.status,
});

/** Newest first, with how many items are in each status. */
export async function listCampaigns() {
  const [campaigns, counts] = await Promise.all([
    prisma.marketingCampaign.findMany({ orderBy: [{ startDate: "desc" }, { id: "desc" }] }),
    prisma.marketingItem.groupBy({ by: ["campaignId", "status"], where: { campaignId: { not: null } }, _count: true }),
  ]);
  return campaigns.map((c) => {
    const mine = counts.filter((n) => n.campaignId === c.id);
    const of = (s: MarketingItem["status"]) => mine.find((n) => n.status === s)?._count ?? 0;
    return { ...campaignDto(c), itemCounts: { DRAFT: of("DRAFT"), READY: of("READY"), POSTED: of("POSTED") } };
  });
}

export async function getCampaign(id: number) {
  const campaign = await prisma.marketingCampaign.findUnique({ where: { id } });
  if (!campaign) throw new HttpError(404, "Campaign not found");
  return { campaign: campaignDto(campaign), items: await listItems({ campaignId: id }) };
}

export async function createCampaign(body: CampaignBody) {
  return campaignDto(await prisma.marketingCampaign.create({ data: campaignData(body) }));
}

export async function updateCampaign(id: number, body: CampaignBody) {
  const before = await prisma.marketingCampaign.findUnique({ where: { id } });
  if (!before) throw new HttpError(404, "Campaign not found");
  const data = campaignData(body);
  const fields = (Object.keys(data) as (keyof typeof data)[]).filter((k) => {
    const a = before[k];
    const b = data[k];
    return a instanceof Date || b instanceof Date ? a?.valueOf() !== b?.valueOf() : a !== b;
  });
  return { campaign: campaignDto(await prisma.marketingCampaign.update({ where: { id }, data })), fields };
}

/** Its items stay, outside any campaign. */
export async function deleteCampaign(id: number) {
  const { count } = await prisma.marketingCampaign.deleteMany({ where: { id } });
  if (count === 0) throw new HttpError(404, "Campaign not found");
}
