import type { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import type { addressBody, addressPatch } from "./schema.js";

const MAX_ADDRESSES = 20;

const addressSelect = {
  id: true,
  name: true,
  phone: true,
  line1: true,
  line2: true,
  landmark: true,
  city: true,
  state: true,
  pincode: true,
  isDefault: true,
} as const;

export const listAddresses = (customerId: number) =>
  prisma.address.findMany({
    where: { customerId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    select: addressSelect,
  });

/** `session`: a phone + name sign-in. Its address is tagged with the session and never changes the account's default. */
export function createAddress(customerId: number, data: z.infer<typeof addressBody>, session?: string) {
  return prisma.$transaction(async (tx) => {
    const count = await tx.address.count({ where: { customerId } });
    if (count >= MAX_ADDRESSES) throw new HttpError(409, `You can save up to ${MAX_ADDRESSES} addresses`);
    const isDefault = !session && (count === 0 || data.isDefault === true);
    if (isDefault) await tx.address.updateMany({ where: { customerId }, data: { isDefault: false } });
    return tx.address.create({ data: { ...data, customerId, isDefault, loginSessionId: session ?? null }, select: addressSelect });
  });
}

export function updateAddress(customerId: number, id: number, data: z.infer<typeof addressPatch>) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({ where: { id, customerId }, select: { isDefault: true } });
    if (!existing) throw new HttpError(404, "Address not found");
    if (data.isDefault === false && existing.isDefault) {
      throw new HttpError(409, "Choose another address as default instead");
    }
    if (data.isDefault) await tx.address.updateMany({ where: { customerId }, data: { isDefault: false } });
    return tx.address.update({ where: { id }, data, select: addressSelect });
  });
}

/** Deleting the default address promotes the most recently added remaining one. */
export function deleteAddress(customerId: number, id: number) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({ where: { id, customerId }, select: { isDefault: true } });
    if (!existing) throw new HttpError(404, "Address not found");
    await tx.address.delete({ where: { id } });
    if (existing.isDefault) {
      const next = await tx.address.findFirst({ where: { customerId }, orderBy: { createdAt: "desc" } });
      if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  });
}

/** Ids of the addresses a phone + name session added itself: the only ones it may see in full or ship to. */
export const sessionAddressIds = async (customerId: number, session: string) =>
  new Set((await prisma.address.findMany({ where: { customerId, loginSessionId: session }, select: { id: true } })).map((a) => a.id));
