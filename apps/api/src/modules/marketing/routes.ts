import { Router } from "express";
import { audit } from "../../lib/audit.js";
import { receiveImage } from "../cms/routes.js";
import { campaignBody, idParam, itemBody, itemListQuery } from "./schema.js";
import * as marketing from "./service.js";

const id = (params: unknown) => idParam.parse(params).id;

/** Mounted at /api/admin/marketing behind requireStaff and the owner/developer role check (see app.ts). */
export const adminMarketingRouter = Router();

adminMarketingRouter.get("/campaigns", async (_req, res) => {
  res.json({ campaigns: await marketing.listCampaigns() });
});
adminMarketingRouter.get("/campaigns/:id", async (req, res) => {
  res.json(await marketing.getCampaign(id(req.params)));
});
adminMarketingRouter.post("/campaigns", async (req, res) => {
  const campaign = await marketing.createCampaign(campaignBody.parse(req.body));
  await audit(req, { action: "marketing.campaign_created", targetType: "MarketingCampaign", targetId: campaign.id });
  res.status(201).json({ campaign });
});
adminMarketingRouter.put("/campaigns/:id", async (req, res) => {
  const { campaign, fields } = await marketing.updateCampaign(id(req.params), campaignBody.parse(req.body));
  if (fields.length > 0) await audit(req, { action: "marketing.campaign_updated", targetType: "MarketingCampaign", targetId: campaign.id, fields });
  res.json({ campaign });
});
adminMarketingRouter.delete("/campaigns/:id", async (req, res) => {
  const campaignId = id(req.params);
  await marketing.deleteCampaign(campaignId);
  await audit(req, { action: "marketing.campaign_deleted", targetType: "MarketingCampaign", targetId: campaignId });
  res.status(204).end();
});

adminMarketingRouter.get("/items", async (req, res) => {
  res.json({ items: await marketing.listItems(itemListQuery.parse(req.query)) });
});
adminMarketingRouter.get("/items/:id", async (req, res) => {
  res.json({ item: await marketing.getItem(id(req.params)) });
});
adminMarketingRouter.post("/items", async (req, res) => {
  const item = await marketing.createItem(itemBody.parse(req.body), req.staff!.id);
  await audit(req, { action: "marketing.item_created", targetType: "MarketingItem", targetId: item.id });
  res.status(201).json({ item });
});
adminMarketingRouter.put("/items/:id", async (req, res) => {
  const { item, fields } = await marketing.updateItem(id(req.params), itemBody.parse(req.body));
  if (fields.length > 0) await audit(req, { action: "marketing.item_updated", targetType: "MarketingItem", targetId: item.id, fields });
  res.json({ item });
});
adminMarketingRouter.post("/items/:id/posted", async (req, res) => {
  const item = await marketing.markPosted(id(req.params));
  await audit(req, { action: "marketing.item_posted", targetType: "MarketingItem", targetId: item.id, fields: ["status"] });
  res.json({ item });
});
adminMarketingRouter.delete("/items/:id", async (req, res) => {
  const itemId = id(req.params);
  await marketing.deleteItem(itemId);
  await audit(req, { action: "marketing.item_deleted", targetType: "MarketingItem", targetId: itemId });
  res.status(204).end();
});

adminMarketingRouter.get("/assets", async (_req, res) => {
  res.json({ assets: await marketing.listAssets() });
});
adminMarketingRouter.post("/assets", receiveImage, async (req, res) => {
  const asset = await marketing.createAsset(req.file?.buffer, req.file?.originalname, req.staff!.id);
  await audit(req, { action: "marketing.asset_uploaded", targetType: "MarketingAsset", targetId: asset.id });
  res.status(201).json({ asset });
});
/** The stored image as an attachment, so a phone saves it to the gallery instead of opening it. */
adminMarketingRouter.get("/assets/:id/download", async (req, res) => {
  const { file, fileName } = await marketing.assetFile(id(req.params));
  res.set("Cache-Control", "private, no-store");
  res.download(file, fileName, { dotfiles: "deny" });
});
adminMarketingRouter.delete("/assets/:id", async (req, res) => {
  const assetId = id(req.params);
  await marketing.deleteAsset(assetId);
  await audit(req, { action: "marketing.asset_deleted", targetType: "MarketingAsset", targetId: assetId });
  res.status(204).end();
});
