import request from "supertest";
import type { Express as App } from "express";
import { prisma } from "../lib/prisma.js";

/**
 * Test phones are +91600000<group><nnn>. Each test file uses its own group (0-9) because
 * vitest runs files in parallel and cleanup must not delete another file's rows.
 */
const prefix = (group: number) => `+91600000${group}`;
export const testPhone = (group: number, n: number) => `${prefix(group)}${String(n).padStart(3, "0")}`;

export async function cleanupTestCustomers(group: number) {
  await prisma.otpRequest.deleteMany({ where: { phone: { startsWith: prefix(group) } } });
  // Orders restrict customer deletion so real order history is never cascaded away.
  await prisma.order.deleteMany({ where: { customer: { phone: { startsWith: prefix(group) } } } });
  await prisma.customer.deleteMany({ where: { phone: { startsWith: prefix(group) } } });
}

/** Logs a customer in through the real OTP flow and returns a cookie-carrying agent. */
export async function loginCustomer(app: App, phone: string, name = "Test Parent") {
  const agent = request.agent(app);
  await agent.post("/api/auth/request-otp").send({ name, phone }).expect(202);
  const { otp } = await prisma.otpRequest.findFirstOrThrow({ where: { phone } });
  await agent.post("/api/auth/verify-otp").send({ phone, otp }).expect(200);
  return agent;
}
