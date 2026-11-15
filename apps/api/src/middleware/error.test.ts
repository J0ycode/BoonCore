import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";

const app = createApp();

describe("body parser errors", () => {
  it("returns 400 with a generic message for malformed JSON and does not log it as a server error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(app).post("/api/auth/request-otp").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid request" });
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("returns 413 with a generic message for an oversized body", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = JSON.stringify({ name: "x".repeat(1024 * 1024 + 10), phone: "+910000000000" });
    const res = await request(app).post("/api/auth/request-otp").set("Content-Type", "application/json").send(body);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Request too large" });
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });
});
