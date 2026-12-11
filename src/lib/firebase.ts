import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("the client is offline")
    ) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
void testConnection();

export interface GoogleSignInResult {
  idToken: string;
  uid: string;
  email: string | null;
  displayName: string | null;
}

/**
 * Open Google Sign-In / Sign-Up popup via Firebase Authentication and return a
 * fresh Firebase ID token to verify on the Express backend.
 */
export async function signInWithGooglePopup(): Promise<GoogleSignInResult> {
  const credential = await signInWithPopup(auth, googleProvider);
  const idToken = await credential.user.getIdToken();
  return {
    idToken,
    uid: credential.user.uid,
    email: credential.user.email,
    displayName: credential.user.displayName,
  };
}

export async function signOutFirebase(): Promise<void> {
  try {
    await firebaseSignOut(auth);
  } catch {
    // Ignore errors when no Firebase session exists
  }
}

export function subscribeToFirebaseAuth(
  cb: (user: FirebaseUser | null) => void,
): () => void {
  return onAuthStateChanged(auth, cb);
}

function clampStr(val: string | null | undefined, maxLen: number): string {
  return String(val ?? "")
    .trim()
    .slice(0, maxLen);
}

export interface ProfileSyncInput {
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  house?: string;
  street?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
}

/**
 * Create or update the signed-in Google customer's profile in Firestore at /users/{uid}.
 */
export async function upsertFirestoreUserProfile(
  input: ProfileSyncInput = {},
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.email) return;

  const uid = fbUser.uid;
  const userPath = `users/${uid}`;
  const userRef = doc(db, "users", uid);

  const rawDisplay = (fbUser.displayName ?? "").trim();
  const displayParts = rawDisplay ? rawDisplay.split(/\s+/) : [];
  const defaultFirst =
    displayParts[0] || fbUser.email.split("@")[0] || "Client";
  const defaultLast = displayParts.slice(1).join(" ") || "";

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        email: clampStr(input.email || fbUser.email, 190).toLowerCase(),
        firstName: clampStr(input.firstName || defaultFirst, 80) || "Client",
        lastName: clampStr(input.lastName ?? defaultLast, 80),
        phone: clampStr(input.phone, 30),
        house: clampStr(input.house, 120),
        street: clampStr(input.street, 190),
        landmark: clampStr(input.landmark, 190),
        city: clampStr(input.city, 120),
        state: clampStr(input.state, 120),
        pincode: clampStr(input.pincode, 20),
        country: clampStr(input.country || "India", 80) || "India",
        role: "customer",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (
      input.phone ||
      input.house ||
      input.street ||
      input.city ||
      input.firstName
    ) {
      await updateDoc(userRef, {
        email: clampStr(input.email || fbUser.email, 190).toLowerCase(),
        firstName: clampStr(input.firstName || defaultFirst, 80) || "Client",
        lastName: clampStr(input.lastName ?? defaultLast, 80),
        phone: clampStr(input.phone, 30),
        house: clampStr(input.house, 120),
        street: clampStr(input.street, 190),
        landmark: clampStr(input.landmark, 190),
        city: clampStr(input.city, 120),
        state: clampStr(input.state, 120),
        pincode: clampStr(input.pincode, 20),
        country: clampStr(input.country || "India", 80) || "India",
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export interface FirestoreOrderLineItem {
  product_id: number;
  product_name: string;
  size: string;
  unit_price: number;
  quantity: number;
  img?: string;
}

export interface SaveOrderFirestoreInput {
  backendOrderId: number;
  razorpayOrderId?: string;
  clientEmail: string;
  clientName: string;
  clientPhone: string;
  shippingAddress: string;
  amountPaise: number;
  status: "pending" | "paid" | "cancelled";
  dispatchStatus: "pending" | "processing" | "dispatched" | "delivered";
  items: FirestoreOrderLineItem[];
}

/**
 * Persist an order onto the signed-in customer's Google account in Firestore
 * (/users/{uid}/orders/{orderDocId}).
 */
export async function saveOrderToGoogleAccount(
  input: SaveOrderFirestoreInput,
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser) return;

  await upsertFirestoreUserProfile({
    email: input.clientEmail,
    phone: input.clientPhone,
  });

  const uid = fbUser.uid;
  const safeOrderDocId = `order_${Math.max(1, Math.trunc(input.backendOrderId))}_${Date.now()}`;
  const path = `users/${uid}/orders/${safeOrderDocId}`;
  const boundedItems = input.items.slice(0, 20).map((it) => ({
    product_id: Number(it.product_id),
    product_name: clampStr(it.product_name, 190),
    size: clampStr(it.size || "XS", 16),
    unit_price: Number(it.unit_price),
    quantity: Math.max(1, Math.trunc(Number(it.quantity) || 1)),
    img: clampStr(it.img, 1000),
  }));

  if (boundedItems.length === 0) return;

  try {
    await setDoc(doc(db, "users", uid, "orders", safeOrderDocId), {
      userId: uid,
      backendOrderId: Math.max(1, Math.trunc(input.backendOrderId)),
      razorpayOrderId: clampStr(input.razorpayOrderId, 128),
      clientEmail: clampStr(input.clientEmail, 190).toLowerCase(),
      clientName: clampStr(input.clientName, 160) || "Client",
      clientPhone: clampStr(input.clientPhone, 30) || "0000000000",
      shippingAddress:
        clampStr(input.shippingAddress, 600) || "Atelier Delivery",
      amountPaise: Math.max(1, Math.trunc(input.amountPaise)),
      currency: "INR",
      status: input.status,
      dispatchStatus: input.dispatchStatus,
      items: boundedItems,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface FlattenedOrderItem {
  id: number;
  product_id: number;
  product_name: string;
  size?: string;
  unit_price: number;
  quantity: number;
  img: string;
  status: string;
  dispatch_status?: string;
  shipping_address?: string | null;
  ordered_at: string;
  expected_delivery: string;
}

/**
 * Read saved orders from the signed-in Google user's Firestore subcollection.
 */
export async function fetchGoogleAccountOrders(): Promise<
  FlattenedOrderItem[]
> {
  const fbUser = auth.currentUser;
  if (!fbUser) return [];

  const uid = fbUser.uid;
  const path = `users/${uid}/orders`;
  try {
    const q = query(
      collection(db, "users", uid, "orders"),
      where("userId", "==", uid),
      limit(50),
    );
    const snap = await getDocs(q);
    const out: FlattenedOrderItem[] = [];

    for (const d of snap.docs) {
      const data = d.data() as {
        backendOrderId?: number;
        status?: string;
        dispatchStatus?: string;
        shippingAddress?: string;
        items?: FirestoreOrderLineItem[];
        createdAt?: Timestamp;
      };
      const createdDate = data.createdAt?.toDate
        ? data.createdAt.toDate()
        : new Date();
      const orderedAtIso = createdDate.toISOString();
      const expectedIso = new Date(
        createdDate.getTime() + 5 * 86400000,
      ).toISOString();
      const orderId = Number(data.backendOrderId) || 1;
      const items = Array.isArray(data.items) ? data.items : [];

      for (const item of items) {
        out.push({
          id: orderId,
          product_id: Number(item.product_id),
          product_name: item.product_name || "Couture Piece",
          size: item.size || "XS",
          unit_price: Number(item.unit_price) || 0,
          quantity: Number(item.quantity) || 1,
          img: item.img || "",
          status: data.status || "paid",
          dispatch_status: data.dispatchStatus || "pending",
          shipping_address: data.shippingAddress || null,
          ordered_at: orderedAtIso,
          expected_delivery: expectedIso,
        });
      }
    }

    out.sort(
      (a, b) =>
        new Date(b.ordered_at).getTime() - new Date(a.ordered_at).getTime(),
    );
    return out;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
