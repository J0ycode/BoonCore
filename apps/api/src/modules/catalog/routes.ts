import { Router } from "express";
import { cached, publicCacheHeaders } from "../../lib/publicCache.js";
import { listProductsQuery, slugParam, suggestQuery } from "./schema.js";
import { suggest } from "./search.js";
import { getCategoryTree, getCollections, getProduct, listProducts } from "./service.js";

export const catalogRouter = Router();

// Public, non-personalised catalog reads: cached in memory and reusable by browsers and Cloudflare.
const publicGet = publicCacheHeaders(60, 300);

catalogRouter.get("/categories", publicGet, async (_req, res) => {
  res.json(await cached("categories", getCategoryTree));
});

catalogRouter.get("/collections", publicGet, async (_req, res) => {
  res.json(await cached("collections", getCollections));
});

catalogRouter.get("/products", publicGet, async (req, res) => {
  const query = listProductsQuery.parse(req.query);
  res.json(await cached(`products:${JSON.stringify(query)}`, () => listProducts(query)));
});

catalogRouter.get("/products/:slug", publicGet, async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  res.json(await cached(`product:${slug}`, () => getProduct(slug)));
});

catalogRouter.get("/search/suggest", publicCacheHeaders(60, 120), async (req, res) => {
  const { q } = suggestQuery.parse(req.query);
  res.json(await cached(`suggest:${q.toLowerCase()}`, () => suggest(q)));
});
