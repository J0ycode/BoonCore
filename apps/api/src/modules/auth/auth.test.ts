import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "./routes.js";

const app = createApp();
const pending = (phone: string) => prisma.otpRequest.findFirst({ where: { phone } });
const requestOtp = (phone: string) => request(app).post("/api/auth/request-otp").send({ name: "Asha", phone });
const verify = (phone: string, otp: string) => request(app).post("/api/auth/verify-otp").send({ phone, otp });
const wrongOtp = (otp: string) => (otp === "000000" ? "111111" : "000000");

beforeEach(async () => {
  await cleanupTestCustomers(1);
  for (const l of [otpIpLimiter, otpPhoneLimiter, verifyIpLimiter]) l.reset();
});
afterAll(async () => {
  await cleanupTestCustomers(1);
  await prisma.$disconnect();
});

describe("customer OTP auth", () => {
  it("request-otp returns 202 without the OTP and stores a 6-digit code valid for 10 minutes", async () => {
    const phone = testPhone(1, 1);
    const res = await requestOtp(phone.slice(3));
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ ok: true, cooldownSeconds: 60 });
    const row = await pending(phone);
    expect(row?.otp).toMatch(/^\d{6}$/);
    expect(JSON.stringify(res.body)).not.toContain(row!.otp);
    const ttl = row!.expiresAt.getTime() - row!.createdAt.getTime();
    expect(Math.round(ttl / 60_000)).toBe(10);
  });

  it("rejects invalid phone numbers", async () => {
    for (const phone of ["12345", "+915123456789", "+1 202 555 0100"]) {
      expect((await requestOtp(phone)).status).toBe(400);
    }
  });

  it("enforces the 60 s resend cooldown", async () => {
    const phone = testPhone(1, 2);
    await requestOtp(phone).expect(202);
    const res = await requestOtp(phone);
    expect(res.status).toBe(429);
    expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("rate limits OTP requests per phone", async () => {
    const phone = testPhone(1, 3);
    for (let i = 0; i < 5; i++) {
      await requestOtp(phone).expect(202);
      await prisma.otpRequest.updateMany({ where: { phone }, data: { createdAt: new Date(Date.now() - 120_000) } });
    }
    expect((await requestOtp(phone)).status).toBe(429);
  });

  it("keeps a pending code when the phone is requested again after the cooldown", async () => {
    const phone = testPhone(1, 8);
    await requestOtp(phone).expect(202);
    const first = (await pending(phone))!;
    await prisma.otpRequest.updateMany({ where: { phone }, data: { createdAt: new Date(Date.now() - 120_000) } });
    await request(app).post("/api/auth/request-otp").send({ name: "Someone Else", phone }).expect(202);
    const rows = await prisma.otpRequest.findMany({ where: { phone } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first.id, otp: first.otp, name: "Asha" });
    expect((await verify(phone, first.otp)).status).toBe(200);
  });

  it("keys the per-phone limit on the client IP too", async () => {
    process.env.TRUST_PROXY = "1";
    const proxied = createApp();
    delete process.env.TRUST_PROXY;
    const phone = testPhone(1, 9);
    const from = (ip: string) => request(proxied).post("/api/auth/request-otp").set("X-Forwarded-For", ip).send({ name: "Asha", phone });
    for (let i = 0; i < 5; i++) {
      await from("203.0.113.1").expect(202);
      await prisma.otpRequest.updateMany({ where: { phone }, data: { createdAt: new Date(Date.now() - 120_000) } });
    }
    expect((await from("203.0.113.1")).status).toBe(429);
    expect((await from("203.0.113.2")).status).toBe(202);
  });

  it("invalidates the request after 5 wrong attempts", async () => {
    const phone = testPhone(1, 4);
    await requestOtp(phone).expect(202);
    const { otp } = (await pending(phone))!;
    for (let left = 4; left >= 1; left--) {
      const res = await verify(phone, wrongOtp(otp));
      expect(res.status).toBe(400);
      expect(res.body.attemptsLeft).toBe(left);
    }
    const locked = await verify(phone, wrongOtp(otp));
    expect(locked.status).toBe(400);
    expect(locked.body.error).toMatch(/too many/i);
    expect(await pending(phone)).toBeNull();
    expect((await verify(phone, otp)).status).toBe(400);
  });

  it("rejects an expired OTP and deletes it", async () => {
    const phone = testPhone(1, 5);
    await requestOtp(phone).expect(202);
    const row = (await pending(phone))!;
    await prisma.otpRequest.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await verify(phone, row.otp)).status).toBe(400);
    expect(await pending(phone)).toBeNull();
  });

  it("logs in with the correct OTP, sets an httpOnly cookie and supports me/logout", async () => {
    const phone = testPhone(1, 6);
    const agent = request.agent(app);
    await agent.post("/api/auth/request-otp").send({ name: "Asha", phone }).expect(202);
    const { otp } = (await pending(phone))!;
    const res = await agent.post("/api/auth/verify-otp").send({ phone, otp });
    expect(res.status).toBe(200);
    expect(res.body.customer).toMatchObject({ name: "Asha", phone, email: null });
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/bb_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(await pending(phone)).toBeNull();
    expect((await verify(phone, otp)).status).toBe(400);

    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.customer.phone).toBe(phone);
    const sessionCookie = cookie.split(";")[0];
    await agent.post("/api/auth/logout").expect(204);
    // A copy of the token taken before logout is revoked too, not just the cookie.
    const replay = await request(app).get("/api/auth/me").set("Cookie", sessionCookie);
    expect(replay.body.customer).toBeNull();
    expect(String(replay.headers["set-cookie"])).toMatch(/bb_session=;/);
    const after = await agent.get("/api/auth/me");
    expect(after.status).toBe(200);
    expect(after.body.customer).toBeNull();
  });

  it("GET /api/auth/me without a cookie returns 200 with no customer", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(200);
    expect(res.body.customer).toBeNull();
  });
});
