import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";

export const newsletterLimiter = new RateLimiter(10, 3600_000);

const body = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(200)) });

export const newsletterRouter = Router();

newsletterRouter.post("/newsletter", limitByIp(newsletterLimiter), async (req, res) => {
  const { email } = body.parse(req.body);
  await prisma.newsletterSubscriber.upsert({ where: { email }, create: { email }, update: {} });
  res.status(204).end();
});
