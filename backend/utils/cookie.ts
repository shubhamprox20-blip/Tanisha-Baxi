import type { Request, Response } from "express";
import { env } from "../config/env.js";
import { AUTH_COOKIE } from "./jwt.js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isHttpsRequest(req?: Request): boolean {
  if (!req) return env.cookieSecure;
  return Boolean(
    req.secure ||
    req.headers["x-forwarded-proto"] === "https" ||
    env.cookieSecure,
  );
}

/** Set the httpOnly session cookie holding the JWT. */
export function setAuthCookie(
  res: Response,
  token: string,
  req?: Request,
): void {
  const secure = isHttpsRequest(req);
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    maxAge: SEVEN_DAYS_MS,
    path: "/",
  });
}

/** Clear the session cookie on logout. */
export function clearAuthCookie(res: Response, req?: Request): void {
  const secure = isHttpsRequest(req);
  res.clearCookie(AUTH_COOKIE, {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    path: "/",
  });
}
