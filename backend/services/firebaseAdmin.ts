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

  const configPath = path.resolve(process.cwd(), "firebase-applet-config.json");
  const raw = fs.readFileSync(configPath, "utf8");
  const config = JSON.parse(raw) as { projectId?: string };

  if (!config.projectId) {
    throw new Error("Missing projectId in firebase-applet-config.json");
  }

  // Initialize with projectId only — verifyIdToken validates Google public keys
  // without requiring IAM/service-account credentials.
  adminApp = initializeApp({ projectId: config.projectId });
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
