import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "Not found" });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: "Invalid request", issues: err.issues });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.details });
    return;
  }
  // Body-parser failures (malformed JSON, oversized body) carry a 4xx status and a `type`; they are client errors.
  const status = typeof err === "object" && err !== null && typeof err.type === "string" ? Number(err.status) : NaN;
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: status === 413 ? "Request too large" : "Invalid request" });
    return;
  }
  console.error(err);
  // Read by the metrics middleware for the developer error log; never sent to the client.
  res.locals.errorMessage = err instanceof Error ? err.message : String(err);
  res.status(500).json({ error: "Internal server error" });
};
