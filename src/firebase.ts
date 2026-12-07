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
  onSnapshot,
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
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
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
  onSnapshot, 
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

async function verifyFirestoreConfigReachable(): Promise<"valid" | "invalid_config" | "network_error"> {
  try {
    const databaseId = resolvedFirebaseConfig.firestoreDatabaseId || "(default)";
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      resolvedFirebaseConfig.projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/test/connection?key=${encodeURIComponent(
      resolvedFirebaseConfig.apiKey
    )}`;
    const res = await fetch(url, { method: "GET", cache: "no-store" });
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
  }
}

// Test connection
async function testConnection() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  const ref = doc(db, 'test', 'connection');
  try {
    await getDocFromServer(ref);
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      try {
        await enableNetwork(db).catch(() => {});
        await getDocFromServer(ref);
      } catch (retryError) {
        if (retryError instanceof Error && retryError.message.includes('the client is offline')) {
          const probe = await verifyFirestoreConfigReachable();
          if (probe === "invalid_config") {
            console.error("Please check your Firebase configuration.");
          }
        }
      }
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    void enableNetwork(db).catch(() => {});
  });
}

void testConnection();
