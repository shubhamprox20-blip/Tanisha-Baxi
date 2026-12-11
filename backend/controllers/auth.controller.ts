import crypto from "node:crypto";
import type { Request, Response } from "express";
import { query } from "../db/pool.js";
import { ApiError } from "../utils/ApiError.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { signAuthToken } from "../utils/jwt.js";
import { clearAuthCookie, setAuthCookie } from "../utils/cookie.js";
import { verifyFirebaseIdToken } from "../services/firebaseAdmin.js";

interface UserRow {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  password_hash: string;
  role: "customer" | "admin";
}

/** Shape returned to the client — never includes the password hash. */
function publicUser(
  u: Pick<
    UserRow,
    "id" | "first_name" | "last_name" | "email" | "phone" | "role"
  >,
) {
  return {
    id: u.id,
    first_name: u.first_name,
    last_name: u.last_name,
    email: u.email,
    phone: u.phone,
    role: u.role,
  };
}

function issueSession(
  req: Request,
  res: Response,
  user: Pick<UserRow, "id" | "email" | "role">,
): string {
  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    role: user.role,
  });
  setAuthCookie(res, token, req);
  return token;
}

export async function googleAuth(req: Request, res: Response): Promise<void> {
  const { idToken } = req.body as { idToken: string };

  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    console.error(
      "[auth] Firebase ID token verification failed:",
      (err as Error).message,
    );
    throw ApiError.unauthorized(
      "Google sign-in verification failed. Please try again.",
    );
  }

  const email = decoded.email?.trim().toLowerCase();
  if (!email) {
    throw ApiError.badRequest(
      "Your Google account must have a valid email address.",
    );
  }

  const existing = await query<UserRow>(
    "SELECT id, first_name, last_name, email, phone, password_hash, role FROM users WHERE email = $1",
    [email],
  );

  let user: Pick<
    UserRow,
    "id" | "first_name" | "last_name" | "email" | "phone" | "role"
  >;
  let isNew = false;

  if (existing.length > 0) {
    user = existing[0];
  } else {
    isNew = true;
    const rawName = (decoded.name ?? "").trim();
    const parts = rawName ? rawName.split(/\s+/) : [];
    const firstName = (parts[0] || email.split("@")[0] || "Valued").slice(
      0,
      80,
    );
    const lastName = (parts.slice(1).join(" ") || "Client").slice(0, 80);
    const unreachableHash = await hashPassword(
      crypto.randomUUID() + crypto.randomBytes(16).toString("hex"),
    );

    const inserted = await query<{ id: number }>(
      `INSERT INTO users
        (first_name, last_name, email, phone, password_hash, house, street, landmark, city, state, pincode, country, role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'customer')
       RETURNING id`,
      [
        firstName,
        lastName,
        email,
        "",
        unreachableHash,
        "",
        "",
        null,
        "",
        "",
        "",
        "India",
      ],
    );

    user = {
      id: inserted[0].id,
      first_name: firstName,
      last_name: lastName,
      email,
      phone: "",
      role: "customer",
    };
  }

  const token = issueSession(req, res, user);
  res.status(isNew ? 201 : 200).json({
    status: "success",
    message: isNew ? "Account created with Google" : "Signed in with Google",
    token,
    user: publicUser(user),
  });
}

export async function login(req: Request, res: Response): Promise<void> {
  const { email, password } = req.body as { email: string; password: string };

  const rows = await query<UserRow>(
    "SELECT id, first_name, last_name, email, phone, password_hash, role FROM users WHERE email = $1",
    [email],
  );
  const user = rows[0];

  // Always run a comparison to avoid leaking which emails exist via timing.
  const ok = user
    ? await verifyPassword(password, user.password_hash)
    : await verifyPassword(
        password,
        "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinva",
      );

  if (!user || !ok) {
    throw ApiError.unauthorized("Invalid email or password");
  }

  const token = issueSession(req, res, user);
  res.json({
    status: "success",
    message: "Logged in successfully",
    token,
    user: publicUser(user),
  });
}

export function logout(req: Request, res: Response): void {
  clearAuthCookie(res, req);
  res.json({ status: "success", message: "Logged out" });
}

export function me(req: Request, res: Response): void {
  if (!req.user) {
    res.json({ logged_in: false });
    return;
  }
  res.json({
    logged_in: true,
    user_id: req.user.sub,
    email: req.user.email,
    role: req.user.role,
  });
}
