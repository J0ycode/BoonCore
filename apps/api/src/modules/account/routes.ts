import { type Request, Router } from "express";
import { requirePhoneOrCustomer } from "../../lib/auth.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { maskAddress } from "../auth/phoneLogin.js";
import { createAddress, deleteAddress, listAddresses, sessionAddressIds, updateAddress } from "./addresses.js";
import { getCart, mergeCart, removeCartItem, setCartItem } from "./cart.js";
import { addressBody, addressPatch, mergeBody, productParam, qtyBody, variantParam, wishlistBody } from "./schema.js";
import { addToWishlist, getWishlist, removeFromWishlist } from "./wishlist.js";

export const accountRouter = Router();

// Allowlisted for phone + name sessions: the address routes below limit them to what they added themselves.
accountRouter.use(["/cart", "/wishlist", "/addresses"], requirePhoneOrCustomer);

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
  const pl = req.phoneLoginSession;
  if (!pl) return void res.json({ addresses });
  // A phone + name sign-in is unverified: it must not read someone else's saved home address, only its own.
  const own = await sessionAddressIds(req.customerId!, pl.sid);
  res.json({ addresses: addresses.map((a) => (own.has(a.id) ? a : { ...maskAddress(a), masked: true })) });
});

accountRouter.post("/addresses", async (req, res) => {
  const address = await createAddress(req.customerId!, addressBody.parse(req.body), req.phoneLoginSession?.sid);
  res.status(201).json({ address });
});

/** A phone + name session may change only addresses it added itself. */
async function assertOwnAddress(req: Request, id: number) {
  const pl = req.phoneLoginSession;
  if (pl && !(await sessionAddressIds(req.customerId!, pl.sid)).has(id)) {
    throw new HttpError(403, "Saved addresses cannot be changed in this sign-in. Add a new address instead.");
  }
}

accountRouter.patch("/addresses/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await assertOwnAddress(req, id);
  const patch = addressPatch.parse(req.body);
  // Changing the account's default address is not allowed in a phone + name session.
  if (req.phoneLoginSession) delete patch.isDefault;
  res.json({ address: await updateAddress(req.customerId!, id, patch) });
});

accountRouter.delete("/addresses/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await assertOwnAddress(req, id);
  await deleteAddress(req.customerId!, id);
  res.status(204).end();
});
