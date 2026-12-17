/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from "fs";
import path from "path";
import { buildHistoricalCentralCadetsSeed } from "../data/historicalCadetsSeed";
import {
  type BirthdayHtmlSnapshotMeta,
  computeBirthdayRosterHash,
  extractBirthdayDataFromHtml,
  extractEligibleBirthdayCadetsFromCollections,
  generateBirthdayCardHtml,
} from "../lib/birthdayHtmlGenerator";
import type { PublicBirthdayCadet } from "../lib/cadetBirthday";

export interface SyncBirthdayHtmlInput {
  centralRecords?: any[];
  cadetProfiles?: any[];
  userProfiles?: any[];
  users?: any[];
  deletedAccounts?: any[];
  cadets?: PublicBirthdayCadet[];
  source: string;
  versionTag?: string;
  forceWrite?: boolean;
}

export interface SyncBirthdayHtmlResult {
  updated: boolean;
  metadata: BirthdayHtmlSnapshotMeta;
  html: string;
  writtenPaths: string[];
}

const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

function atomicWriteUtf8(filePath: string, content: string): boolean {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch {
    return false;
  }
}

function readJsonSafe<T = any>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function resolveBirthdayHtmlPaths(dataRootDir: string): {
  dataFilePath: string;
  publicFilePath: string;
  distFilePath: string;
} {
  return {
    dataFilePath: path.join(dataRootDir, "birthday-card.html"),
    publicFilePath: path.join(process.cwd(), "public", "birthday-card.html"),
    distFilePath: path.join(process.cwd(), "dist", "birthday-card.html"),
  };
}

export function readExistingBirthdayCardHtml(dataRootDir: string): string | null {
  const paths = resolveBirthdayHtmlPaths(dataRootDir);
  for (const candidate of [paths.dataFilePath, paths.publicFilePath, paths.distFilePath]) {
    try {
      if (fs.existsSync(candidate)) {
        const content = fs.readFileSync(candidate, "utf8");
        if (content && content.includes("bncc-birthday-data")) {
          return content;
        }
      }
    } catch {
      // Try next fallback location
    }
  }
  return null;
}

export function getExistingBirthdayHtmlMeta(dataRootDir: string): BirthdayHtmlSnapshotMeta | null {
  const html = readExistingBirthdayCardHtml(dataRootDir);
  if (!html) return null;
  return extractBirthdayDataFromHtml(html)?.metadata || null;
}

/**
 * Converts authorized Central Database / Firebase collections into a strictly non-PII
 * standalone HTML Birthday Card (`birthday-card.html`) and persists it atomically.
 */
export function syncBirthdayHtmlSnapshot(
  dataRootDir: string,
  input: SyncBirthdayHtmlInput
): SyncBirthdayHtmlResult {
  const cadets: PublicBirthdayCadet[] = Array.isArray(input.cadets)
    ? input.cadets
    : extractEligibleBirthdayCadetsFromCollections({
        centralRecords: input.centralRecords,
        cadetProfiles: input.cadetProfiles,
        userProfiles: input.userProfiles,
        users: input.users,
        deletedAccounts: input.deletedAccounts,
        fallbackCentralRecords: buildHistoricalCentralCadetsSeed(),
      });

  const nextHash = computeBirthdayRosterHash(cadets);
  const paths = resolveBirthdayHtmlPaths(dataRootDir);
  const existingDataHtml = fs.existsSync(paths.dataFilePath)
    ? fs.readFileSync(paths.dataFilePath, "utf8")
    : "";
  const existingPublicHtml = fs.existsSync(paths.publicFilePath)
    ? fs.readFileSync(paths.publicFilePath, "utf8")
    : "";
  const existingExtracted = existingDataHtml
    ? extractBirthdayDataFromHtml(existingDataHtml)
    : existingPublicHtml
      ? extractBirthdayDataFromHtml(existingPublicHtml)
      : null;

  const isFirebaseUpgrade =
    String(input.source || "").includes("firebase") &&
    !String(existingExtracted?.metadata?.source || "").includes("firebase");

  const distDirExists = fs.existsSync(path.join(process.cwd(), "dist"));
  const distMissing = distDirExists && !fs.existsSync(paths.distFilePath);

  if (
    !input.forceWrite &&
    !isFirebaseUpgrade &&
    !distMissing &&
    existingExtracted?.metadata?.rosterHash === nextHash &&
    existingDataHtml &&
    existingPublicHtml
  ) {
    return {
      updated: false,
      metadata: existingExtracted.metadata,
      html: existingDataHtml,
      writtenPaths: [],
    };
  }

  const generatedAt = new Date().toISOString();
  const html = generateBirthdayCardHtml(cadets, {
    generatedAt,
    source: input.source,
    ...(input.versionTag ? { versionTag: input.versionTag } : {}),
  });

  const metadata = extractBirthdayDataFromHtml(html)?.metadata || {
    schemaVersion: "bncc-birthday-html-v1",
    generatedAt,
    source: input.source,
    ...(input.versionTag ? { versionTag: input.versionTag } : {}),
    rosterHash: nextHash,
    totalEligibleCadets: cadets.length,
  };

  const writtenPaths: string[] = [];
  if (atomicWriteUtf8(paths.dataFilePath, html)) {
    writtenPaths.push(paths.dataFilePath);
  }
  if (atomicWriteUtf8(paths.publicFilePath, html)) {
    writtenPaths.push(paths.publicFilePath);
  }
  if (distDirExists && atomicWriteUtf8(paths.distFilePath, html)) {
    writtenPaths.push(paths.distFilePath);
  }

  return {
    updated: true,
    metadata,
    html,
    writtenPaths,
  };
}

/**
 * Reads local central-cadets.json, cadet-system.json, and deleted-accounts.json (or latest backup)
 * and regenerates birthday-card.html.
 */
export function syncBirthdayHtmlFromDiskStores(
  dataRootDir: string,
  options?: { source?: string; versionTag?: string; forceWrite?: boolean }
): SyncBirthdayHtmlResult {
  const centralRaw = readJsonSafe<any>(path.join(dataRootDir, "central-cadets.json"), null);
  const centralRecords = Array.isArray(centralRaw?.records)
    ? centralRaw.records
    : Array.isArray(centralRaw)
      ? centralRaw
      : [];

  const sysRaw = readJsonSafe<any>(path.join(dataRootDir, "cadet-system.json"), {});
  const deletedRaw = readJsonSafe<any[]>(path.join(dataRootDir, "deleted-accounts.json"), []);

  // Also check latest central backup snapshot if local files don't yet contain Firestore-synced profiles
  const backupLatest = readJsonSafe<any>(
    path.join(dataRootDir, "cbcc-bncc-portal-db", "database-backups", "latest.json"),
    null
  );
  const backupCols = backupLatest?.collections || {};

  return syncBirthdayHtmlSnapshot(dataRootDir, {
    centralRecords:
      centralRecords.length > 0
        ? centralRecords
        : Array.isArray(backupCols.centralRecords)
          ? backupCols.centralRecords
          : [],
    cadetProfiles:
      Array.isArray(sysRaw?.cadetProfiles) && sysRaw.cadetProfiles.length > 0
        ? sysRaw.cadetProfiles
        : Array.isArray(backupCols.cadetProfiles)
          ? backupCols.cadetProfiles
          : [],
    userProfiles:
      Array.isArray(sysRaw?.userProfiles) && sysRaw.userProfiles.length > 0
        ? sysRaw.userProfiles
        : Array.isArray(backupCols.userProfiles)
          ? backupCols.userProfiles
          : [],
    users:
      Array.isArray(sysRaw?.users) && sysRaw.users.length > 0
        ? sysRaw.users
        : Array.isArray(backupCols.users)
          ? backupCols.users
          : [],
    deletedAccounts: Array.isArray(deletedRaw) ? deletedRaw : [],
    source: options?.source || "central_database_sync",
    versionTag: options?.versionTag,
    forceWrite: options?.forceWrite,
  });
}

/**
 * Debounced background trigger so frequent store writes cleanly convert database updates to HTML
 * without adding latency to synchronous routes.
 */
export function scheduleBirthdayHtmlRefresh(
  dataRootDir: string,
  source = "database_mutation"
): void {
  const existing = refreshTimers.get(dataRootDir);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    refreshTimers.delete(dataRootDir);
    try {
      syncBirthdayHtmlFromDiskStores(dataRootDir, { source });
    } catch (err) {
      console.warn("[BIRTHDAY HTML] Background refresh failed:", err);
    }
  }, 120);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
  refreshTimers.set(dataRootDir, timer);
}
