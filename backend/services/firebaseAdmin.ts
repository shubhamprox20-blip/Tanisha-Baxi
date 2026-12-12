
import fs from "node:fs";
import path from "node:path";
import { getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";

let adminApp: App | null = null;

function getFirebaseAdminApp(): App {
  if (adminApp) return adminApp;

  if (getApps().length > 0) {
    adminApp = getApp();
    return adminApp;
  }

  // Prefer the Vercel environment variable.
  let projectId = process.env.FIREBASE_PROJECT_ID;

  // Local development fallback.
  if (!projectId) {
    const configPath = path.resolve(
      process.cwd(),
      "firebase-applet-config.json",
    );

    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, "utf8");
      const config = JSON.parse(raw) as { projectId?: string };
      projectId = config.projectId;
    }
  }

  if (!projectId) {
    throw new Error(
      "Missing FIREBASE_PROJECT_ID environment variable or Firebase config file",
    );
  }

  adminApp = initializeApp({ projectId });
  return adminApp;
}

/**
 * Verify a Firebase ID token issued by the client's Google Sign-In flow.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
): Promise<DecodedIdToken> {
  const app = getFirebaseAdminApp();
  return getAuth(app).verifyIdToken(idToken);
}
