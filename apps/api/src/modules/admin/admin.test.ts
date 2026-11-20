import argon2 from "argon2";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";

const app = createApp();
const email = "phase2-test-admin@boonbaby.test";
const password = "correct-horse-battery-staple";

beforeAll(async () => {
  await cleanupTestCustomers(2);
  await prisma.user.deleteMany({ where: { username: email } });
  await prisma.user.create({ data: { username: email, name: "Test Admin", role: "OWNER", passwordHash: await argon2.hash(password) } });
});
afterAll(async () => {
  await cleanupTestCustomers(2);
  await prisma.user.deleteMany({ where: { username: email } });
  await prisma.$disconnect();
});

describe("admin auth", () => {
  it.each(["/api/admin/otp-requests", "/api/admin/auth/me", "/api/admin/anything"])(
    "GET %s without a staff cookie returns 401",
    async (path) => {
      expect((await request(app).get(path)).status).toBe(401);
    },
  );

  it("mark-sent without a staff cookie returns 401", async () => {
    expect((await request(app).post("/api/admin/otp-requests/1/mark-sent")).status).toBe(401);
  });

  it("does not accept a customer token as a staff session", async () => {
    const token = jwt.sign({}, process.env.JWT_SECRET!, { subject: "1", audience: "customer", issuer: "boon-baby-api" });
    const res = await request(app).get("/api/admin/auth/me").set("Cookie", `bb_staff=${token}`);
    expect(res.status).toBe(401);
  });

  it("rejects a wrong password", async () => {
    const res = await request(app).post("/api/admin/auth/login").send({ username: email, password: "wrong-password" });
    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("logs in, lists pending OTP requests with a wa.me link and marks one sent", async () => {
    const agent = request.agent(app);
    const login = await agent.post("/api/admin/auth/login").send({ username: email.toUpperCase(), password });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ username: email, role: "OWNER" });
    expect(String(login.headers["set-cookie"])).toMatch(/bb_staff=.*HttpOnly/);
    expect((await agent.get("/api/admin/auth/me")).body.user.username).toBe(email);

    const phone = testPhone(2, 101);
    await request(app).post("/api/auth/request-otp").send({ name: "Meera", phone }).expect(202);
    const list = await agent.get("/api/admin/otp-requests");
    expect(list.status).toBe(200);
    const row = list.body.requests.find((r: { phone: string }) => r.phone === phone);
    expect(row).toMatchObject({ name: "Meera", sentAt: null });
    expect(row.otp).toMatch(/^\d{6}$/);
    expect(row.waLink.startsWith(`https://wa.me/${phone.slice(1)}?text=`)).toBe(true);
    expect(decodeURIComponent(row.waLink.split("text=")[1])).toContain(row.otp);

    await agent.post(`/api/admin/otp-requests/${row.id}/mark-sent`).expect(204);
    const marked = await prisma.otpRequest.findUniqueOrThrow({ where: { id: row.id }, include: { sentBy: true } });
    expect(marked.sentAt).not.toBeNull();
    expect(marked.sentBy?.username).toBe(email);
    expect((await agent.post("/api/admin/otp-requests/999999999/mark-sent")).status).toBe(404);

    const staffCookie = String(login.headers["set-cookie"]).split(";")[0];
    await agent.post("/api/admin/auth/logout").expect(204);
    expect((await agent.get("/api/admin/auth/me")).status).toBe(401);
    // A copy of the token taken before logout is revoked too, not just the cookie.
    expect((await request(app).get("/api/admin/auth/me").set("Cookie", staffCookie)).status).toBe(401);
  });

  it("issues a browser-session cookie, and ending a closed tab's session clears only this browser", async () => {
    const tab = request.agent(app);
    const login = await tab.post("/api/admin/auth/login").send({ username: email, password }).expect(200);
    const cookie = String(login.headers["set-cookie"]);
    expect(cookie).toMatch(/bb_staff=/);
    expect(cookie).not.toMatch(/Max-Age|Expires/i);
    const otherDevice = cookie.split(";")[0];
    const ended = await tab.post("/api/admin/auth/end-tab-session").expect(204);
    expect(String(ended.headers["set-cookie"])).toMatch(/bb_staff=;/);
    // Without a session it is still allowed (the app calls it before it knows).
    await request(app).post("/api/admin/auth/end-tab-session").expect(204);
    // The account stays signed in on other devices: no tokenVersion bump.
    expect((await request(app).get("/api/admin/auth/me").set("Cookie", otherDevice)).status).toBe(200);
  });
});

describe("admin password change", () => {
  const pwUser = "p6pw-test-admin";
  const oldPassword = "old-pass-123";

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: pwUser } });
    await prisma.user.create({
      data: { username: pwUser, name: "PW Admin", role: "OWNER", passwordHash: await argon2.hash(oldPassword) },
    });
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { username: pwUser } });
  });

  it("needs a session, checks the current password, and signs out other sessions", async () => {
    expect((await request(app).post("/api/admin/auth/password").send({})).status).toBe(401);

    const mine = request.agent(app);
    const other = request.agent(app);
    await mine.post("/api/admin/auth/login").send({ username: pwUser, password: oldPassword }).expect(200);
    await other.post("/api/admin/auth/login").send({ username: pwUser, password: oldPassword }).expect(200);

    const wrong = await mine.post("/api/admin/auth/password").send({ currentPassword: "nope", newPassword: "newpw1" });
    expect(wrong.status).toBe(400);
    const short = await mine.post("/api/admin/auth/password").send({ currentPassword: oldPassword, newPassword: "12345" });
    expect(short.status).toBe(400);

    await mine.post("/api/admin/auth/password").send({ currentPassword: oldPassword, newPassword: "newpw1" }).expect(204);
    expect((await mine.get("/api/admin/auth/me")).status).toBe(200);
    expect((await other.get("/api/admin/auth/me")).status).toBe(401);

    expect((await request(app).post("/api/admin/auth/login").send({ username: pwUser, password: oldPassword })).status).toBe(401);
    expect((await request(app).post("/api/admin/auth/login").send({ username: pwUser, password: "newpw1" })).status).toBe(200);
  });
});
