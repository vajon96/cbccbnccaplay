/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DHAKA_TIME_ZONE,
  OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS,
  type PublicBirthdayCadet,
  parseBirthMonthDay,
  sanitizeBirthdayPhotoUrl,
} from "./cadetBirthday";

export const BIRTHDAY_HTML_SCHEMA_VERSION = "bncc-birthday-html-v1" as const;

export interface BirthdayHtmlSnapshotMeta {
  schemaVersion: typeof BIRTHDAY_HTML_SCHEMA_VERSION;
  generatedAt: string;
  source: string;
  versionTag?: string;
  rosterHash: string;
  totalEligibleCadets: number;
}

export interface BirthdayHtmlEmbeddedPayload {
  metadata: BirthdayHtmlSnapshotMeta;
  cadets: PublicBirthdayCadet[];
}

export interface BirthdayCollectionsInput {
  centralRecords?: any[];
  cadetProfiles?: any[];
  userProfiles?: any[];
  users?: any[];
  deletedAccounts?: any[];
  fallbackCentralRecords?: any[];
}

function isIneligibleStatus(statusRaw?: string | null): boolean {
  const s = String(statusRaw || "").trim();
  if (!s) return false;
  return /\b(suspended|inactive|rejected|removed|cancelled|deleted|banned)\b/i.test(s);
}

function normalizePhotoCandidate(urlRaw?: string | null): string {
  const cleaned = sanitizeBirthdayPhotoUrl(urlRaw);
  if (!cleaned) return "";
  if (cleaned.startsWith("/api/media/private/") || cleaned.startsWith("private/")) {
    return "";
  }
  return cleaned;
}

function buildDesignation(params: {
  wing?: string;
  platoon?: string;
  rank?: string;
  batch?: string;
  isFormerCadet: boolean;
}): { wing: string; platoon: string; designation: string } {
  const wing = String(params.wing || "").trim() || "Army Wing";
  const rawPlatoon = String(params.platoon || "").trim();
  const batch = String(params.batch || "").trim();
  const platoon =
    rawPlatoon ||
    (batch ? `Cox's Bazar City College BNCC Platoon (${batch})` : "Cox's Bazar City College BNCC Platoon");
  const rank = String(params.rank || "").trim();

  const parts = [
    rank && !/^cadet$/i.test(rank) ? rank : params.isFormerCadet ? "Ex-Cadet" : "Cadet",
    wing,
    rawPlatoon || "CBCC BNCC Platoon",
  ].filter(Boolean);

  return {
    wing,
    platoon,
    designation: Array.from(new Set(parts)).join(" · "),
  };
}

/**
 * Normalizes eligible active & Ex-Cadet birthday entries from Central Database / Firestore snapshots.
 * Strictly projects NON-PII fields only (never includes birth year, raw DOB, email, phone, address, NID, or parent details).
 */
export function extractEligibleBirthdayCadetsFromCollections(
  input: BirthdayCollectionsInput
): PublicBirthdayCadet[] {
  const rawCentral =
    Array.isArray(input.centralRecords) && input.centralRecords.length > 0
      ? input.centralRecords
      : Array.isArray(input.fallbackCentralRecords)
        ? input.fallbackCentralRecords
        : [];
  const cadetProfiles = Array.isArray(input.cadetProfiles) ? input.cadetProfiles : [];
  const users = Array.isArray(input.users) ? input.users : [];
  const userProfiles = Array.isArray(input.userProfiles) ? input.userProfiles : [];
  const deletedAccounts = Array.isArray(input.deletedAccounts) ? input.deletedAccounts : [];

  const deletedUids = new Set<string>();
  const deletedRecordIds = new Set<string>();
  for (const entry of deletedAccounts) {
    if (entry?.uid) deletedUids.add(String(entry.uid).trim());
    if (entry?.applicantId) deletedUids.add(String(entry.applicantId).trim());
    if (entry?.centralRecordId) deletedRecordIds.add(String(entry.centralRecordId).trim());
    if (entry?.targetRecordId) deletedRecordIds.add(String(entry.targetRecordId).trim());
  }

  const userByUid = new Map<string, any>();
  for (const u of users) {
    const uid = String(u?.uid || u?.id || "").trim();
    if (uid) userByUid.set(uid, u);
  }

  const userProfileByUid = new Map<string, any>();
  for (const up of userProfiles) {
    const uid = String(up?.uid || up?.id || "").trim();
    if (uid) userProfileByUid.set(uid, up);
  }

  const cadetProfileByUid = new Map<string, any>();
  const cadetProfileByRecordId = new Map<string, any>();
  const cadetProfileByNumber = new Map<string, any>();
  for (const cp of cadetProfiles) {
    if (cp?.userId) cadetProfileByUid.set(String(cp.userId).trim(), cp);
    if (cp?.centralRecordId) cadetProfileByRecordId.set(String(cp.centralRecordId).trim(), cp);
    for (const num of [cp?.currentProfileCadetNumber, cp?.officialCadetNumber, cp?.cadetNumber]) {
      const cleanNum = String(num || "").trim().toUpperCase();
      if (cleanNum) cadetProfileByNumber.set(cleanNum, cp);
    }
  }

  const dedupMap = new Map<string, PublicBirthdayCadet>();

  for (const rec of rawCentral) {
    const recId = String(rec?.internalRecordId || rec?.id || "").trim();
    const rawNumber = String(
      rec?.linkedProfileCadetNumber || rec?.officialCadetNumber || rec?.cadetNumber || ""
    ).trim();
    if (!recId || !rawNumber) continue;
    if (deletedRecordIds.has(recId)) continue;
    if (rec.claimedByUserId && deletedUids.has(String(rec.claimedByUserId).trim())) continue;
    if (isIneligibleStatus(rec.currentOrFormerStatus)) continue;

    const linkedUid = String(rec.claimedByUserId || "").trim();
    const linkedUser = linkedUid ? userByUid.get(linkedUid) : undefined;
    if (
      linkedUser &&
      (linkedUser.isActive === false || isIneligibleStatus(linkedUser.accountStatus))
    ) {
      continue;
    }

    const linkedCp =
      cadetProfileByRecordId.get(recId) ||
      (linkedUid ? cadetProfileByUid.get(linkedUid) : undefined) ||
      cadetProfileByNumber.get(rawNumber.toUpperCase());

    if (linkedCp && isIneligibleStatus(linkedCp.cadetStatus)) {
      continue;
    }

    const linkedUp = linkedUid ? userProfileByUid.get(linkedUid) : undefined;
    const parsedDob = parseBirthMonthDay(
      rec.dateOfBirth || rec.dob || linkedUp?.dob || linkedUser?.dob || "",
      rec.allDatesOfBirth
    );
    if (!parsedDob) continue;

    const fullName = String(linkedCp?.fullNameEnglish || rec.fullName || "").trim();
    if (!fullName) continue;

    const rejectedPhoto = rec.photoApprovalStatus === "REJECTED";
    const photoCandidate =
      (!rejectedPhoto && normalizePhotoCandidate(linkedCp?.photoUrl)) ||
      (!rejectedPhoto && normalizePhotoCandidate(rec.currentPhotoUrl)) ||
      normalizePhotoCandidate(rec.originalPhotoUrl) ||
      normalizePhotoCandidate(rec.profilePhotoUrl) ||
      normalizePhotoCandidate(linkedUp?.photoURL) ||
      "";

    const isFormer =
      typeof linkedCp?.cadetStatus === "string"
        ? linkedCp.cadetStatus === "Ex-Cadet"
        : Boolean(rec.isFormerCadet);

    const desig = buildDesignation({
      wing: linkedCp?.wing || rec.wing,
      platoon: linkedCp?.platoon || rec.platoonResponsibility,
      rank: linkedCp?.currentRank || rec.rank,
      batch: rec.batch,
      isFormerCadet: isFormer,
    });

    const canonicalKey = `CN:${String(rec.officialCadetNumber || rec.cadetNumber || recId)
      .trim()
      .toUpperCase()}`;

    if (!dedupMap.has(canonicalKey)) {
      const banglaName = String(linkedCp?.fullNameBangla || rec.banglaName || "").trim();
      const batch = String(linkedCp?.batch || rec.batch || "").trim();
      const hideCadetNumber =
        rec.hideCadetNumberOnPublic === true ||
        linkedCp?.hideCadetNumberOnPublic === true ||
        rec.showCadetNumber === false ||
        linkedCp?.showCadetNumber === false;
      dedupMap.set(canonicalKey, {
        id: recId,
        fullName,
        ...(banglaName ? { banglaName } : {}),
        cadetNumber: rawNumber,
        ...(hideCadetNumber ? { showCadetNumber: false } : { showCadetNumber: true }),
        ...(batch ? { batch } : {}),
        wing: desig.wing,
        platoon: desig.platoon,
        designation: desig.designation,
        rank: String(linkedCp?.currentRank || rec.rank || (isFormer ? "Ex-Cadet" : "Cadet")).trim(),
        institution: String(
          linkedCp?.institution || rec.institution || "Cox's Bazar City College"
        ).trim(),
        isFormerCadet: isFormer,
        photoUrl: photoCandidate,
        birthMonth: parsedDob.birthMonth,
        birthDay: parsedDob.birthDay,
      });
    }
  }

  for (const cp of cadetProfiles) {
    const uid = String(cp?.userId || "").trim();
    if (!uid || deletedUids.has(uid)) continue;
    if (isIneligibleStatus(cp?.cadetStatus)) continue;
    if (cp?.cadetStatus !== "Active Cadet" && cp?.cadetStatus !== "Ex-Cadet") continue;

    const rawNumber = String(
      cp?.currentProfileCadetNumber || cp?.officialCadetNumber || cp?.cadetNumber || ""
    ).trim();
    if (!rawNumber) continue;

    const canonicalKey = `CN:${String(cp?.officialCadetNumber || cp?.cadetNumber || uid)
      .trim()
      .toUpperCase()}`;
    if (dedupMap.has(canonicalKey)) continue;

    const user = userByUid.get(uid);
    if (user && (user.isActive === false || isIneligibleStatus(user.accountStatus))) {
      continue;
    }
    const up = userProfileByUid.get(uid);
    const parsedDob = parseBirthMonthDay(cp?.dateOfBirth || cp?.dob || up?.dob || user?.dob || "");
    if (!parsedDob) continue;

    const fullName = String(cp?.fullNameEnglish || up?.fullNameEnglish || user?.displayName || "").trim();
    if (!fullName) continue;

    const isFormer = cp.cadetStatus === "Ex-Cadet";
    const desig = buildDesignation({
      wing: cp?.wing,
      platoon: cp?.platoon,
      rank: cp?.currentRank,
      isFormerCadet: isFormer,
    });

    const banglaName = String(cp?.fullNameBangla || up?.fullNameBangla || "").trim();
    const batch = String(cp?.batch || "").trim();
    const hideCadetNumber =
      cp?.hideCadetNumberOnPublic === true || cp?.showCadetNumber === false;
    dedupMap.set(canonicalKey, {
      id: String(cp?.centralRecordId || cp?.id || uid),
      fullName,
      ...(banglaName ? { banglaName } : {}),
      cadetNumber: rawNumber,
      ...(hideCadetNumber ? { showCadetNumber: false } : { showCadetNumber: true }),
      ...(batch ? { batch } : {}),
      wing: desig.wing,
      platoon: desig.platoon,
      designation: desig.designation,
      rank: String(cp?.currentRank || (isFormer ? "Ex-Cadet" : "Cadet")).trim(),
      institution: String(cp?.institution || up?.institution || "Cox's Bazar City College").trim(),
      isFormerCadet: isFormer,
      photoUrl:
        normalizePhotoCandidate(cp?.photoUrl) ||
        normalizePhotoCandidate(cp?.originalPhotoUrl) ||
        normalizePhotoCandidate(up?.photoURL) ||
        "",
      birthMonth: parsedDob.birthMonth,
      birthDay: parsedDob.birthDay,
    });
  }

  return Array.from(dedupMap.values()).sort(
    (a, b) => a.cadetNumber.localeCompare(b.cadetNumber) || a.fullName.localeCompare(b.fullName)
  );
}

/**
 * Deterministic portable hash (runs cleanly in both Node.js & browser) to detect roster changes.
 */
export function computeBirthdayRosterHash(cadets: PublicBirthdayCadet[]): string {
  const canonical = cadets
    .map((c) =>
      [
        c.id,
        c.cadetNumber,
        c.fullName,
        c.banglaName || "",
        c.wing,
        c.platoon,
        c.rank,
        c.institution,
        c.isFormerCadet ? "1" : "0",
        c.photoUrl || "",
        `${String(c.birthMonth).padStart(2, "0")}-${String(c.birthDay).padStart(2, "0")}`,
      ].join("|")
    )
    .sort()
    .join("\n");

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}-${cadets.length}`;
}

function escapeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

/**
 * Converts sanitized cadet birthday roster into a complete, self-contained HTML Birthday Card document.
 * Requires zero runtime Firebase or database connections to operate.
 */
export function generateBirthdayCardHtml(
  cadets: PublicBirthdayCadet[],
  options?: {
    generatedAt?: string;
    source?: string;
    versionTag?: string;
  }
): string {
  const sanitizedCadets: PublicBirthdayCadet[] = cadets
    .filter((c) => {
      const m = Number(c?.birthMonth);
      const d = Number(c?.birthDay);
      return Boolean(c?.fullName && c?.cadetNumber && m >= 1 && m <= 12 && d >= 1 && d <= 31);
    })
    .map((c) => ({
      id: String(c.id || c.cadetNumber),
      fullName: String(c.fullName || "").trim(),
      ...(c.banglaName ? { banglaName: String(c.banglaName).trim() } : {}),
      cadetNumber: String(c.cadetNumber || "").trim(),
      ...(c.showCadetNumber === false ? { showCadetNumber: false } : { showCadetNumber: true }),
      ...(c.batch ? { batch: String(c.batch).trim() } : {}),
      wing: String(c.wing || "Army Wing").trim(),
      platoon: String(c.platoon || "Cox's Bazar City College BNCC Platoon").trim(),
      designation: String(c.designation || "").trim(),
      rank: String(c.rank || (c.isFormerCadet ? "Ex-Cadet" : "Cadet")).trim(),
      institution: String(c.institution || "Cox's Bazar City College").trim(),
      isFormerCadet: Boolean(c.isFormerCadet),
      photoUrl: normalizePhotoCandidate(c.photoUrl),
      birthMonth: Number(c.birthMonth),
      birthDay: Number(c.birthDay),
    }))
    .sort((a, b) => a.cadetNumber.localeCompare(b.cadetNumber) || a.fullName.localeCompare(b.fullName));

  const generatedAt = options?.generatedAt || new Date().toISOString();
  const source = String(options?.source || "central_database_sync").trim();
  const rosterHash = computeBirthdayRosterHash(sanitizedCadets);

  const payload: BirthdayHtmlEmbeddedPayload = {
    metadata: {
      schemaVersion: BIRTHDAY_HTML_SCHEMA_VERSION,
      generatedAt,
      source,
      ...(options?.versionTag ? { versionTag: options.versionTag } : {}),
      rosterHash,
      totalEligibleCadets: sanitizedCadets.length,
    },
    cadets: sanitizedCadets,
  };

  const payloadJson = escapeJsonForHtmlScript(payload);
  const wishesJson = escapeJsonForHtmlScript(OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>BNCC Birthday Wishes Card — Cox's Bazar City College</title>
  <meta name="robots" content="noindex" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: transparent;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, "Noto Sans Bengali", sans-serif;
      color: #ffffff;
      -webkit-font-smoothing: antialiased;
    }
    [hidden] { display: none !important; }

    @keyframes bnccBalloonFloat {
      0%, 100% { transform: translate3d(0, 0, 0) rotate(-1.5deg); }
      50% { transform: translate3d(0, -10px, 0) rotate(1.5deg); }
    }
    @keyframes bnccConfettiFall {
      0% { transform: translate3d(0, -18px, 0) rotate(0deg); opacity: 0; }
      15% { opacity: 0.72; }
      85% { opacity: 0.72; }
      100% { transform: translate3d(14px, 240px, 0) rotate(220deg); opacity: 0; }
    }
    @keyframes bnccCandleFlicker {
      0%, 100% { transform: scaleY(1) scaleX(1); opacity: 0.95; }
      50% { transform: scaleY(1.12) scaleX(0.92); opacity: 1; }
    }

    @media (prefers-reduced-motion: reduce) {
      .bncc-balloon-float, .bncc-balloon-float-slow, .bncc-confetti-piece, .bncc-candle-flame {
        animation: none !important;
      }
    }

    .bncc-wrap {
      max-width: 80rem;
      margin: 0 auto;
      padding: 0 1rem;
    }
    .bncc-card {
      position: relative;
      overflow: hidden;
      border-radius: 1rem;
      background: linear-gradient(135deg, #00152E 0%, #002147 52%, #082B59 100%);
      border: 1px solid rgba(197, 160, 89, 0.45);
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.45);
      padding: 1.5rem;
    }
    @media (min-width: 640px) {
      .bncc-wrap { padding: 0 1.5rem; }
      .bncc-card { padding: 2rem; }
    }
    @media (min-width: 1024px) {
      .bncc-wrap { padding: 0 2rem; }
      .bncc-card { padding: 2.5rem; }
    }
    .bncc-glow-a {
      pointer-events: none;
      position: absolute;
      top: -6rem;
      left: -6rem;
      width: 18rem;
      height: 18rem;
      border-radius: 9999px;
      background: rgba(197, 160, 89, 0.12);
      filter: blur(48px);
    }
    .bncc-glow-b {
      pointer-events: none;
      position: absolute;
      bottom: -6rem;
      right: -6rem;
      width: 18rem;
      height: 18rem;
      border-radius: 9999px;
      background: rgba(56, 189, 248, 0.1);
      filter: blur(48px);
    }
    .bncc-confetti-layer {
      pointer-events: none;
      position: absolute;
      inset: 0;
      overflow: hidden;
    }
    .bncc-confetti-piece {
      position: absolute;
      top: 0;
      width: 8px;
      height: 12px;
      border-radius: 2px;
      animation: bnccConfettiFall 6.5s linear infinite;
      will-change: transform, opacity;
    }
    .bncc-balloon-left, .bncc-balloon-right {
      display: none;
      position: absolute;
      top: -0.5rem;
      z-index: 0;
      pointer-events: none;
      user-select: none;
      opacity: 0.85;
    }
    .bncc-balloon-left { left: 0.75rem; }
    .bncc-balloon-right { right: 0.75rem; }
    @media (min-width: 640px) {
      .bncc-balloon-left, .bncc-balloon-right { display: block; }
    }
    .bncc-balloon-float { animation: bnccBalloonFloat 5.2s ease-in-out infinite; }
    .bncc-balloon-float-slow { animation: bnccBalloonFloat 6.4s ease-in-out infinite; }
    .bncc-candle-flame {
      transform-origin: center bottom;
      animation: bnccCandleFlicker 1.6s ease-in-out infinite;
    }
    .bncc-content {
      position: relative;
      z-index: 10;
      display: flex;
      flex-direction: column;
      gap: 2rem;
    }
    .bncc-header {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      max-width: 42rem;
      margin: 0 auto;
      gap: 0.75rem;
    }
    .bncc-unit-label {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      color: #E5C784;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.22em;
    }
    .bncc-title {
      margin: 0;
      font-size: 1.5rem;
      line-height: 1.2;
      font-weight: 800;
      color: #ffffff;
      letter-spacing: -0.015em;
    }
    @media (min-width: 640px) { .bncc-title { font-size: 1.875rem; } }
    @media (min-width: 1024px) { .bncc-title { font-size: 2.25rem; } }
    .bncc-date {
      margin: 0;
      font-size: 0.75rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      text-transform: uppercase;
      letter-spacing: 0.18em;
      color: #E5C784;
    }
    .bncc-spotlight {
      max-width: 56rem;
      width: 100%;
      margin: 0 auto;
      border-radius: 1rem;
      background: rgba(4, 23, 49, 0.9);
      border: 1px solid rgba(197, 160, 89, 0.35);
      padding: 1.5rem;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.35);
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.5rem;
      align-items: center;
    }
    @media (min-width: 768px) {
      .bncc-spotlight {
        grid-template-columns: 4fr 8fr;
        padding: 2rem;
        gap: 2rem;
      }
    }
    .bncc-photo-box {
      width: 11rem;
      height: 11rem;
      margin: 0 auto;
      border-radius: 1rem;
      overflow: hidden;
      border: 2px solid #C5A059;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
      background: #00152E;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    @media (min-width: 640px) {
      .bncc-photo-box { width: 13rem; height: 13rem; }
    }
    .bncc-photo-box-sm {
      width: 8rem;
      height: 8rem;
      margin: 0 auto;
      border-radius: 1rem;
      overflow: hidden;
      border: 2px solid #C5A059;
      box-shadow: 0 12px 20px -5px rgba(0, 0, 0, 0.45);
      background: #00152E;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    @media (min-width: 640px) {
      .bncc-photo-box-sm { width: 9rem; height: 9rem; }
    }
    .bncc-photo-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: top;
      display: block;
    }
    .bncc-initials {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, #0B2E59 0%, #00152E 100%);
      color: #E5C784;
      font-weight: 800;
      font-size: 1.35rem;
      letter-spacing: 0.08em;
    }
    .bncc-cadet-meta { text-align: center; }
    @media (min-width: 768px) { .bncc-spotlight .bncc-cadet-meta { text-align: left; } }
    .bncc-cadet-no {
      margin: 0 0 0.35rem 0;
      font-size: 0.75rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.16em;
      color: #C5A059;
    }
    .bncc-cadet-name {
      margin: 0;
      font-size: 1.5rem;
      font-weight: 800;
      color: #ffffff;
    }
    @media (min-width: 640px) { .bncc-cadet-name { font-size: 1.875rem; } }
    .bncc-cadet-bn { margin: 0.35rem 0 0 0; font-size: 0.875rem; color: #CBD5E1; }
    .bncc-cadet-wing { margin: 0.35rem 0 0 0; font-size: 0.875rem; font-weight: 600; color: #E5C784; }
    .bncc-cadet-inst { margin: 0.3rem 0 0 0; font-size: 0.75rem; color: #CBD5E1; }
    .bncc-wish-box {
      margin-top: 1rem;
      border-radius: 0.75rem;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.1);
      padding: 1.125rem;
      font-size: 0.875rem;
      line-height: 1.6;
      color: #F1F5F9;
    }
    .bncc-wish-head { margin: 0 0 0.45rem 0; font-weight: 800; color: #FDE68A; font-size: 1rem; }
    .bncc-wish-body { margin: 0 0 0.45rem 0; color: #E2E8F0; }
    .bncc-wish-sign { margin: 0; font-weight: 600; color: #E5C784; }
    .bncc-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
    }
    @media (min-width: 768px) { .bncc-grid.cols-2, .bncc-grid.cols-3 { grid-template-columns: repeat(2, 1fr); } }
    @media (min-width: 1024px) { .bncc-grid.cols-3 { grid-template-columns: repeat(3, 1fr); } }
    .bncc-grid-card {
      border-radius: 1rem;
      background: rgba(4, 23, 49, 0.9);
      border: 1px solid rgba(197, 160, 89, 0.35);
      padding: 1.25rem;
      box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.3);
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 1rem;
    }
    .bncc-banner-wish {
      max-width: 48rem;
      margin: 0 auto;
      border-radius: 0.75rem;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(197, 160, 89, 0.3);
      padding: 1.25rem;
      text-align: center;
    }
  </style>
</head>
<body>
  <section id="bncc-birthday-root" data-testid="birthday-wishes-section" class="bncc-wrap" hidden></section>

  <script id="bncc-birthday-data" type="application/json">${payloadJson}</script>
  <script>
    (function () {
      var DHAKA_TZ = "${DHAKA_TIME_ZONE}";
      var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      var WISHES = ${wishesJson};
      var CONFETTI = [
        { left: "6%", delay: "0s", duration: "6.4s", color: "#C5A059" },
        { left: "14%", delay: "1.3s", duration: "7.1s", color: "#E5C784" },
        { left: "23%", delay: "0.7s", duration: "6.8s", color: "#60A5FA" },
        { left: "34%", delay: "2.1s", duration: "7.4s", color: "#F43F5E" },
        { left: "46%", delay: "0.4s", duration: "6.2s", color: "#C5A059" },
        { left: "58%", delay: "1.8s", duration: "6.9s", color: "#34D399" },
        { left: "69%", delay: "0.9s", duration: "7.2s", color: "#E5C784" },
        { left: "79%", delay: "2.4s", duration: "6.6s", color: "#60A5FA" },
        { left: "89%", delay: "1.1s", duration: "7.0s", color: "#C5A059" },
        { left: "94%", delay: "2.8s", duration: "6.3s", color: "#F43F5E" }
      ];

      function esc(str) {
        return String(str == null ? "" : str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      }

      function getDhakaParts(d) {
        var dt = d || new Date();
        var fmt = new Intl.DateTimeFormat("en-CA", {
          timeZone: DHAKA_TZ,
          year: "numeric", month: "2-digit", day: "2-digit",
          hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
        });
        var parts = fmt.formatToParts(dt);
        function val(type) {
          for (var i = 0; i < parts.length; i++) {
            if (parts[i].type === type) return Number(parts[i].value || 0);
          }
          return 0;
        }
        var year = val("year");
        var month = val("month");
        var day = val("day");
        var hour = val("hour");
        if (hour === 24) hour = 0;
        var minute = val("minute");
        var second = val("second");
        var elapsed = ((hour * 60 + minute) * 60 + second) * 1000 + dt.getMilliseconds();
        return {
          year: year,
          month: month,
          day: day,
          msUntilMidnight: Math.max(1000, 86400000 - elapsed),
          formatted: String(day).padStart(2, "0") + " " + (MONTHS[month - 1] || "") + " " + year
        };
      }

      function isLeapYear(y) {
        return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      }

      function isBirthdayToday(c, dhaka) {
        var bm = Number(c && c.birthMonth);
        var bd = Number(c && c.birthDay);
        if (bm === 2 && bd === 29 && !isLeapYear(dhaka.year)) {
          return dhaka.month === 2 && dhaka.day === 28;
        }
        return bm === dhaka.month && bd === dhaka.day;
      }

      function initialsFor(name) {
        var parts = String(name || "").trim().split(/\\s+/).filter(Boolean);
        if (!parts.length) return "BN";
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      }

      function resolvePhoto(url) {
        var raw = String(url || "").trim();
        if (!raw || raw.indexOf("/api/media/private/") === 0 || raw.indexOf("private/") === 0) return "";
        return raw;
      }

      function cakeSvg() {
        return '<svg viewBox="0 0 96 96" style="width:76px;height:76px;flex-shrink:0;" aria-hidden="true">' +
          '<g class="bncc-candle-flame">' +
            '<path d="M34 15 C31.5 20, 31.5 23.5, 34 25 C36.5 23.5, 36.5 20, 34 15 Z" fill="#FDE047" />' +
            '<path d="M48 11 C45 17, 45 21.5, 48 23.5 C51 21.5, 51 17, 48 11 Z" fill="#FBBF24" />' +
            '<path d="M62 15 C59.5 20, 59.5 23.5, 62 25 C64.5 23.5, 64.5 20, 62 15 Z" fill="#FDE047" />' +
          '</g>' +
          '<rect x="32" y="25" width="4" height="12" rx="1.5" fill="#F8FAFC" />' +
          '<rect x="46" y="23" width="4" height="14" rx="1.5" fill="#E5C784" />' +
          '<rect x="60" y="25" width="4" height="12" rx="1.5" fill="#F8FAFC" />' +
          '<rect x="26" y="37" width="44" height="18" rx="5" fill="#0B3566" stroke="#C5A059" stroke-width="1.5" />' +
          '<path d="M26 42 Q31.5 47 37 42 T48 42 T59 42 T70 42" fill="none" stroke="#F8FAFC" stroke-width="2.5" stroke-linecap="round" />' +
          '<rect x="16" y="55" width="64" height="22" rx="6" fill="#062244" stroke="#C5A059" stroke-width="1.8" />' +
          '<path d="M16 61 Q22 66 28 61 T40 61 T52 61 T64 61 T80 61" fill="none" stroke="#C5A059" stroke-width="2.2" stroke-linecap="round" />' +
          '<circle cx="48" cy="69" r="4.5" fill="#C5A059" />' +
          '<circle cx="48" cy="69" r="2" fill="#00152E" />' +
          '<rect x="10" y="77" width="76" height="5" rx="2.5" fill="#C5A059" />' +
        '</svg>';
      }

      function balloonSvg(cls) {
        return '<svg viewBox="0 0 110 130" style="width:92px;height:108px;" class="' + cls + '" aria-hidden="true">' +
          '<path d="M32 76 Q28 100 35 124" stroke="#C5A059" stroke-opacity="0.55" stroke-width="1.2" fill="none" />' +
          '<path d="M58 64 Q60 94 55 124" stroke="#E5C784" stroke-opacity="0.65" stroke-width="1.2" fill="none" />' +
          '<path d="M82 82 Q78 104 75 124" stroke="#C5A059" stroke-opacity="0.55" stroke-width="1.2" fill="none" />' +
          '<ellipse cx="32" cy="48" rx="19" ry="24" fill="#0F4482" stroke="#C5A059" stroke-width="1.2" />' +
          '<ellipse cx="26" cy="40" rx="4.5" ry="8" fill="#FFFFFF" fill-opacity="0.18" transform="rotate(-18 26 40)" />' +
          '<polygon points="32,72 29,76 35,76" fill="#0F4482" />' +
          '<ellipse cx="58" cy="36" rx="21" ry="26" fill="#C5A059" />' +
          '<ellipse cx="51" cy="28" rx="5" ry="9" fill="#FFFFFF" fill-opacity="0.28" transform="rotate(-18 51 28)" />' +
          '<polygon points="58,62 55,66 61,66" fill="#C5A059" />' +
          '<ellipse cx="82" cy="54" rx="17" ry="22" fill="#A62C3C" stroke="#E5C784" stroke-width="1.1" />' +
          '<ellipse cx="77" cy="46" rx="3.8" ry="7" fill="#FFFFFF" fill-opacity="0.2" transform="rotate(-18 77 46)" />' +
          '<polygon points="82,76 79,80 85,80" fill="#A62C3C" />' +
        '</svg>';
      }

      function portraitHtml(cadet) {
        var src = resolvePhoto(cadet.photoUrl);
        var initials = esc(initialsFor(cadet.fullName));
        if (!src) {
          return '<div class="bncc-initials"><span>' + initials + '</span></div>';
        }
        return '<img class="bncc-photo-img" src="' + esc(src) + '" alt="' + esc(cadet.fullName) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.outerHTML=\\'<div class=\\\\\\'bncc-initials\\\\\\'><span>' + initials + '</span></div>\\'" />';
      }

      function getRequestedCadetToken() {
        try {
          var params = new URLSearchParams(window.location.search || "");
          var q = (params.get("cadet") || params.get("id") || params.get("cadetNumber") || "").trim();
          if (q) return q;
          var hash = String(window.location.hash || "").replace(/^#/, "");
          if (hash.indexOf("cadet=") === 0) {
            return decodeURIComponent(hash.slice(6)).trim();
          }
        } catch (e) {}
        return "";
      }

      function render() {
        var root = document.getElementById("bncc-birthday-root");
        var dataEl = document.getElementById("bncc-birthday-data");
        if (!root || !dataEl) return;

        var parsed;
        try {
          parsed = JSON.parse(dataEl.textContent || "{}");
        } catch (e) {
          root.hidden = true;
          root.innerHTML = "";
          return;
        }

        var cadets = Array.isArray(parsed.cadets) ? parsed.cadets : [];
        var dhaka = getDhakaParts();
        var todayCadets = cadets.filter(function (c) { return isBirthdayToday(c, dhaka); });

        var requestedToken = getRequestedCadetToken();
        var directCadet = null;
        if (requestedToken) {
          var needle = requestedToken.toLowerCase();
          for (var i = 0; i < cadets.length; i++) {
            var candidate = cadets[i];
            if (
              String(candidate.id || "").toLowerCase() === needle ||
              String(candidate.cadetNumber || "").toLowerCase() === needle
            ) {
              directCadet = candidate;
              break;
            }
          }
        }

        var visibleCadets = directCadet ? [directCadet] : todayCadets;
        if (!visibleCadets.length) {
          root.hidden = true;
          root.innerHTML = "";
          return;
        }

        var isSingle = visibleCadets.length === 1;
        var confettiHtml = CONFETTI.map(function (p) {
          return '<span class="bncc-confetti-piece" style="left:' + p.left + ';background:' + p.color + ';animation-delay:' + p.delay + ';animation-duration:' + p.duration + ';"></span>';
        }).join("");

        var bodyHtml = "";
        if (isSingle) {
          var c = visibleCadets[0];
          var showNo = c.showCadetNumber !== false && c.cadetNumber;
          bodyHtml =
            '<article data-testid="birthday-cadet-card-' + esc(c.cadetNumber) + '" class="bncc-spotlight">' +
              '<div class="bncc-photo-box">' + portraitHtml(c) + '</div>' +
              '<div class="bncc-cadet-meta">' +
                (showNo ? '<p class="bncc-cadet-no">Cadet No: ' + esc(c.cadetNumber) + '</p>' : '') +
                '<h3 class="bncc-cadet-name">' + esc(c.fullName) + '</h3>' +
                (c.banglaName ? '<p class="bncc-cadet-bn">' + esc(c.banglaName) + '</p>' : '') +
                (c.batch ? '<p class="bncc-cadet-bn" style="color:#E5C784;font-weight:700;">Batch: ' + esc(c.batch) + '</p>' : '') +
                '<p class="bncc-cadet-wing">' + esc(c.wing) + ' · ' + esc(c.platoon) + '</p>' +
                '<p class="bncc-cadet-inst">' + esc(c.rank) + ' · ' + (c.isFormerCadet ? 'Ex-Cadet' : 'Active Cadet') + ' · ' + esc(c.institution) + '</p>' +
                '<div class="bncc-wish-box">' +
                  '<p class="bncc-wish-head">' + esc(WISHES[0]) + '</p>' +
                  '<p class="bncc-wish-body">' + esc(WISHES[1]) + '</p>' +
                  '<p class="bncc-wish-sign">' + esc(WISHES[2]) + '</p>' +
                '</div>' +
                (directCadet && todayCadets.length > 1
                  ? '<p style="margin:0.85rem 0 0;font-size:0.75rem;"><a href="?" style="color:#E5C784;font-weight:700;text-decoration:underline;">View all ' + todayCadets.length + ' birthdays today</a></p>'
                  : '') +
              '</div>' +
            '</article>';
        } else {
          var colsCls = visibleCadets.length === 2 ? "cols-2" : "cols-3";
          var cardsHtml = visibleCadets.map(function (c) {
            var showNo = c.showCadetNumber !== false && c.cadetNumber;
            return '<article data-testid="birthday-cadet-card-' + esc(c.cadetNumber) + '" class="bncc-grid-card">' +
              '<div class="bncc-photo-box-sm">' + portraitHtml(c) + '</div>' +
              '<div class="bncc-cadet-meta">' +
                (showNo ? '<p class="bncc-cadet-no">Cadet No: ' + esc(c.cadetNumber) + '</p>' : '') +
                '<h3 class="bncc-cadet-name" style="font-size:1.15rem;">' + esc(c.fullName) + '</h3>' +
                (c.banglaName ? '<p class="bncc-cadet-bn" style="font-size:0.75rem;">' + esc(c.banglaName) + '</p>' : '') +
                (c.batch ? '<p class="bncc-cadet-bn" style="font-size:0.75rem;color:#E5C784;">Batch: ' + esc(c.batch) + '</p>' : '') +
                '<p class="bncc-cadet-wing" style="font-size:0.75rem;">' + esc(c.wing) + ' · ' + esc(c.platoon) + '</p>' +
                '<p class="bncc-cadet-inst">' + esc(c.rank) + ' · ' + (c.isFormerCadet ? 'Ex-Cadet' : 'Active Cadet') + '</p>' +
              '</div>' +
              '<div class="bncc-wish-box" style="width:100%;margin-top:auto;font-size:0.75rem;">' +
                '<p class="bncc-wish-head" style="font-size:0.82rem;">' + esc(WISHES[0]) + '</p>' +
                '<p class="bncc-wish-sign">' + esc(WISHES[2]) + '</p>' +
              '</div>' +
            '</article>';
          }).join("");

          bodyHtml =
            '<div class="bncc-banner-wish">' +
              '<p class="bncc-wish-head">' + esc(WISHES[0]) + '</p>' +
              '<p class="bncc-wish-body">' + esc(WISHES[1]) + '</p>' +
              '<p class="bncc-wish-sign">' + esc(WISHES[2]) + '</p>' +
            '</div>' +
            '<div class="bncc-grid ' + colsCls + '">' + cardsHtml + '</div>';
        }

        var headerDateText = directCadet
          ? esc(String(directCadet.birthDay).padStart(2, "0") + " " + (MONTHS[(Number(directCadet.birthMonth) || 1) - 1] || "") + " " + dhaka.year)
          : esc(dhaka.formatted);

        root.innerHTML =
          '<div class="bncc-card">' +
            '<div class="bncc-glow-a" aria-hidden="true"></div>' +
            '<div class="bncc-glow-b" aria-hidden="true"></div>' +
            '<div class="bncc-confetti-layer" aria-hidden="true">' + confettiHtml + '</div>' +
            '<div class="bncc-balloon-left" aria-hidden="true">' + balloonSvg("bncc-balloon-float") + '</div>' +
            '<div class="bncc-balloon-right" aria-hidden="true">' + balloonSvg("bncc-balloon-float-slow") + '</div>' +
            '<div class="bncc-content">' +
              '<div class="bncc-header">' +
                cakeSvg() +
                '<div class="bncc-unit-label"><span>Cox&#39;s Bazar City College BNCC Platoon</span></div>' +
                '<h2 class="bncc-title">' + (isSingle ? ('Happy Birthday, ' + esc(visibleCadets[0].fullName)) : 'Celebrating ' + visibleCadets.length + ' Platoon Birthdays Today') + '</h2>' +
                '<p class="bncc-date">' + headerDateText + ' · Bangladesh Standard Time</p>' +
              '</div>' +
              bodyHtml +
            '</div>' +
          '</div>';
        root.hidden = false;
      }

      render();
      var dhaka = getDhakaParts();
      setTimeout(render, dhaka.msUntilMidnight + 1200);
      setInterval(render, 60 * 1000);
    })();
  </script>
</body>
</html>
`;
}

/**
 * Extracts strictly non-PII cadet birthday records & HTML metadata directly from generated birthday-card.html.
 */
export function extractBirthdayDataFromHtml(html: string): BirthdayHtmlEmbeddedPayload | null {
  const raw = String(html || "");
  if (!raw.includes("bncc-birthday-data")) return null;

  let jsonText = "";
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(raw, "text/html");
      const el = doc.getElementById("bncc-birthday-data");
      jsonText = el?.textContent || "";
    } catch {
      jsonText = "";
    }
  }

  if (!jsonText) {
    const match = raw.match(
      /<script\b[^>]*id=["']bncc-birthday-data["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (match?.[1]) {
      jsonText = match[1];
    }
  }

  if (!jsonText.trim()) return null;

  try {
    const normalizedJson = jsonText
      .replace(/\\u003c/gi, "<")
      .replace(/\\u003e/gi, ">")
      .replace(/\\u0026/gi, "&");
    const parsed = JSON.parse(normalizedJson);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.cadets)) {
      return null;
    }

    const cadets: PublicBirthdayCadet[] = [];
    for (const item of parsed.cadets) {
      if (!item || typeof item !== "object") continue;
      const birthMonth = Number(item.birthMonth);
      const birthDay = Number(item.birthDay);
      if (
        !Number.isInteger(birthMonth) ||
        !Number.isInteger(birthDay) ||
        birthMonth < 1 ||
        birthMonth > 12 ||
        birthDay < 1 ||
        birthDay > 31
      ) {
        continue;
      }
      const fullName = String(item.fullName || "").trim();
      const cadetNumber = String(item.cadetNumber || "").trim();
      if (!fullName || !cadetNumber) continue;

      cadets.push({
        id: String(item.id || cadetNumber),
        fullName,
        ...(item.banglaName ? { banglaName: String(item.banglaName).trim() } : {}),
        cadetNumber,
        ...(item.showCadetNumber === false ? { showCadetNumber: false } : { showCadetNumber: true }),
        ...(item.batch ? { batch: String(item.batch).trim() } : {}),
        wing: String(item.wing || "Army Wing").trim(),
        platoon: String(item.platoon || "Cox's Bazar City College BNCC Platoon").trim(),
        designation: String(item.designation || "").trim(),
        rank: String(item.rank || (item.isFormerCadet ? "Ex-Cadet" : "Cadet")).trim(),
        institution: String(item.institution || "Cox's Bazar City College").trim(),
        isFormerCadet: Boolean(item.isFormerCadet),
        photoUrl: normalizePhotoCandidate(item.photoUrl),
        birthMonth,
        birthDay,
      });
    }

    const rawMeta = parsed.metadata && typeof parsed.metadata === "object" ? parsed.metadata : {};
    const metadata: BirthdayHtmlSnapshotMeta = {
      schemaVersion: BIRTHDAY_HTML_SCHEMA_VERSION,
      generatedAt: String(rawMeta.generatedAt || ""),
      source: String(rawMeta.source || "birthday_card_html"),
      ...(rawMeta.versionTag ? { versionTag: String(rawMeta.versionTag) } : {}),
      rosterHash: String(rawMeta.rosterHash || computeBirthdayRosterHash(cadets)),
      totalEligibleCadets: cadets.length,
    };

    return { metadata, cadets };
  } catch {
    return null;
  }
}
