import { initializeApp } from "firebase/app";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updatePassword,
  updateProfile,
  EmailAuthProvider,
  reauthenticateWithCredential,
  signOut,
  onAuthStateChanged,
} from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
  type Unsubscribe,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  where,
  onSnapshot as rawOnSnapshot,
  getDocFromServer,
  enableNetwork,
  Timestamp,
  serverTimestamp,
  addDoc,
  limit,
  writeBatch,
  runTransaction,
} from "firebase/firestore";
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL, deleteObject } from "firebase/storage";
import bundledFirebaseConfig from "../firebase-applet-config.json";

const envStr = (v?: string) => (typeof v === "string" ? v.trim() : "");

const resolvedProjectId =
  envStr(import.meta.env.VITE_FIREBASE_PROJECT_ID) || bundledFirebaseConfig.projectId;
const isSameBundledProject = resolvedProjectId === bundledFirebaseConfig.projectId;

const resolvedFirebaseConfig = {
  apiKey: envStr(import.meta.env.VITE_FIREBASE_API_KEY) || bundledFirebaseConfig.apiKey,
  authDomain:
    envStr(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) ||
    (isSameBundledProject
      ? bundledFirebaseConfig.authDomain
      : `${resolvedProjectId}.firebaseapp.com`),
  projectId: resolvedProjectId,
  storageBucket:
    envStr(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) ||
    (isSameBundledProject
      ? bundledFirebaseConfig.storageBucket
      : `${resolvedProjectId}.firebasestorage.app`),
  messagingSenderId:
    envStr(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) ||
    bundledFirebaseConfig.messagingSenderId,
  appId: envStr(import.meta.env.VITE_FIREBASE_APP_ID) || bundledFirebaseConfig.appId,
  measurementId:
    envStr(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID) ||
    bundledFirebaseConfig.measurementId,
  firestoreDatabaseId:
    envStr(import.meta.env.VITE_FIREBASE_DATABASE_ID) ||
    bundledFirebaseConfig.firestoreDatabaseId,
};

const app = initializeApp(resolvedFirebaseConfig);
export const auth = getAuth(app);

function initFirestoreDb(): Firestore {
  try {
    const transportSettings =
      typeof window !== "undefined"
        ? {
            experimentalForceLongPolling: true,
            experimentalLongPollingOptions: { timeoutSeconds: 20 },
          }
        : {};
    return initializeFirestore(
      app,
      {
        ...transportSettings,
        localCache: memoryLocalCache(),
        ignoreUndefinedProperties: true,
      },
      resolvedFirebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId);
  }
}

export const db = initFirestoreDb();
export const storage = getStorage(app);

/**
 * React StrictMode-safe wrapper around Firestore's `onSnapshot`.
 * Defers listener attachment briefly so synchronous mount->unmount->mount cycles
 * do not rapidly attach/detach WatchStream targets (preventing SDK 13.x `ca9`/`b815` `ve: -1`).
 */
export const onSnapshot = ((...args: any[]): Unsubscribe => {
  let disposed = false;
  let innerUnsub: Unsubscribe | null = null;

  const target = args[0];
  const rest = args.slice(1).map((arg) => {
    if (typeof arg === "function") {
      return (...cbArgs: any[]) => {
        if (!disposed) {
          return arg(...cbArgs);
        }
      };
    }
    if (arg && typeof arg === "object" && ("next" in arg || "error" in arg || "complete" in arg)) {
      const obs: Record<string, any> = {};
      if (typeof arg.next === "function") {
        obs.next = (v: any) => {
          if (!disposed) arg.next(v);
        };
      }
      if (typeof arg.error === "function") {
        obs.error = (e: any) => {
          if (!disposed) arg.error(e);
        };
      }
      if (typeof arg.complete === "function") {
        obs.complete = () => {
          if (!disposed) arg.complete();
        };
      }
      return obs;
    }
    return arg;
  });

  const timer = setTimeout(() => {
    if (disposed) return;
    try {
      innerUnsub = (rawOnSnapshot as (...a: any[]) => Unsubscribe)(target, ...rest);
    } catch (err) {
      const maybeOnError = rest.find((a, idx) => idx > 0 && typeof a === "function");
      if (typeof maybeOnError === "function") {
        maybeOnError(err);
      }
    }
  }, 30);

  return () => {
    disposed = true;
    clearTimeout(timer);
    if (innerUnsub) {
      try {
        innerUnsub();
      } catch {
        // Ignore teardown errors if stream already closed
      }
      innerUnsub = null;
    }
  };
}) as typeof rawOnSnapshot;

export { 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updatePassword,
  updateProfile,
  EmailAuthProvider,
  reauthenticateWithCredential,
  signOut,
  onAuthStateChanged, 
  collection, 
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  updateDoc, 
  deleteDoc, 
  query, 
  orderBy, 
  where,
  getDocFromServer,
  Timestamp,
  serverTimestamp,
  addDoc,
  limit,
  writeBatch,
  runTransaction,
  storageRef,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject
};

// Error Handling Spec for Firestore Operations
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
}

export function reportFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  return errInfo;
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function verifyFirestoreConfigReachable(): Promise<
  "valid" | "invalid_config" | "network_error"
> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "network_error";
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
  try {
    const databaseId = resolvedFirebaseConfig.firestoreDatabaseId || "(default)";
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      resolvedFirebaseConfig.projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/test/connection?key=${encodeURIComponent(
      resolvedFirebaseConfig.apiKey
    )}`;
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (res.ok || res.status === 403) return "valid";
    const bodyText = await res.text().catch(() => "");
    if (res.status === 404) {
      if (/database|project/i.test(bodyText) && !/documents\/test\/connection/i.test(bodyText)) {
        return "invalid_config";
      }
      return "valid";
    }
    if (res.status === 400 || res.status === 401) {
      return "invalid_config";
    }
    return "network_error";
  } catch {
    return "network_error";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Test connection
async function testConnection() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  const probe = await verifyFirestoreConfigReachable();
  if (probe === "invalid_config") {
    console.error("Please check your Firebase configuration.");
    return;
  }
  if (probe !== "valid") {
    return;
  }
  const ref = doc(db, 'test', 'connection');
  try {
    await getDocFromServer(ref);
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      const recheck = await verifyFirestoreConfigReachable();
      if (recheck === "invalid_config") {
        console.error("Please check your Firebase configuration.");
      }
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    void enableNetwork(db)
      .then(() => testConnection())
      .catch(() => {});
  });
  setTimeout(() => {
    void testConnection();
  }, 300);
}
