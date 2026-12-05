import { Router } from "express";
import { requireCustomer } from "../../lib/auth.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { maskAddress } from "../auth/phoneLogin.js";
import { createAddress, deleteAddress, listAddresses, updateAddress } from "./addresses.js";
import { getCart, mergeCart, removeCartItem, setCartItem } from "./cart.js";
import { addressBody, addressPatch, mergeBody, productParam, qtyBody, variantParam, wishlistBody } from "./schema.js";
import { addToWishlist, getWishlist, removeFromWishlist } from "./wishlist.js";

export const accountRouter = Router();

accountRouter.use(["/cart", "/wishlist", "/addresses"], requireCustomer);

accountRouter.get("/cart", async (req, res) => {
  res.json(await getCart(req.customerId!));
});

accountRouter.put("/cart/items/:variantId", async (req, res) => {
  const { variantId } = variantParam.parse(req.params);
  const { qty } = qtyBody.parse(req.body);
  res.json(await setCartItem(req.customerId!, variantId, qty));
});

accountRouter.delete("/cart/items/:variantId", async (req, res) => {
  const { variantId } = variantParam.parse(req.params);
  res.json(await removeCartItem(req.customerId!, variantId));
});

accountRouter.post("/cart/merge", async (req, res) => {
  const { items } = mergeBody.parse(req.body);
  res.json(await mergeCart(req.customerId!, items));
});

accountRouter.get("/wishlist", async (req, res) => {
  res.json(await getWishlist(req.customerId!));
});

accountRouter.post("/wishlist", async (req, res) => {
  const { productId } = wishlistBody.parse(req.body);
  await addToWishlist(req.customerId!, productId);
  res.status(201).end();
});

accountRouter.delete("/wishlist/:productId", async (req, res) => {
  const { productId } = productParam.parse(req.params);
  await removeFromWishlist(req.customerId!, productId);
  res.status(204).end();
});

accountRouter.get("/addresses", async (req, res) => {
  const addresses = await listAddresses(req.customerId!);
  // A phone + name sign-in is unverified: it must not read someone else's saved home address.
  res.json({ addresses: req.phoneLoginSession ? addresses.map((a) => ({ ...maskAddress(a), masked: true })) : addresses });
});

accountRouter.post("/addresses", async (req, res) => {
  const address = await createAddress(req.customerId!, addressBody.parse(req.body));
  res.status(201).json({ address });
});

const noPhoneSession = (req: { phoneLoginSession?: unknown }) => {
  if (req.phoneLoginSession) throw new HttpError(403, "Saved addresses cannot be changed in this sign-in. Add a new address instead.");
};

accountRouter.patch("/addresses/:id", async (req, res) => {
  noPhoneSession(req);
  const { id } = idParam.parse(req.params);
  res.json({ address: await updateAddress(req.customerId!, id, addressPatch.parse(req.body)) });
});

accountRouter.delete("/addresses/:id", async (req, res) => {
  noPhoneSession(req);
  const { id } = idParam.parse(req.params);
  await deleteAddress(req.customerId!, id);
  res.status(204).end();
});
