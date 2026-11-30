import {
  CentralCadetRecord,
  CentralDataSource,
  CadetImportConflict,
} from "../types/centralCadet";

export const STANDARD_CENTRAL_IMPORT_FIELDS: Array<{
  key: string;
  label: string;
  required?: boolean;
}> = [
  { key: "cadetNumber", label: "Cadet Number", required: true },
  { key: "exCadetNumber", label: "Ex-Cadet Number" },
  { key: "fullName", label: "Full Name", required: true },
  { key: "alternativeName", label: "Alternative Name / Known As" },
  { key: "banglaName", label: "Bangla Name" },
  { key: "fatherName", label: "Father's Name" },
  { key: "motherName", label: "Mother's Name" },
  { key: "gender", label: "Gender" },
  { key: "dateOfBirth", label: "Date of Birth" },
  { key: "bloodGroup", label: "Blood Group" },
  { key: "mobileNumber", label: "Mobile Number" },
  { key: "guardianContact", label: "Guardian / Emergency Contact" },
  { key: "nidOrBirthCert", label: "NID / Birth Certificate" },
  { key: "emailAddress", label: "Email Address" },
  { key: "batch", label: "Batch" },
  { key: "wing", label: "BNCC Wing" },
  { key: "rank", label: "Rank" },
  { key: "currentOrFormerStatus", label: "Current / Former Status" },
  { key: "platoonResponsibility", label: "Platoon Responsibility" },
  { key: "servicePeriod", label: "Service Period" },
  { key: "previousDesignation", label: "Previous Designation" },
  { key: "certificateInfo", label: "Certificate Information" },
  { key: "additionalServiceRecords", label: "Additional Service Records" },
  { key: "institution", label: "Institution" },
  { key: "division", label: "Division" },
  { key: "district", label: "District" },
  { key: "upazila", label: "Upazila" },
  { key: "fullAddress", label: "Full Address" },
  { key: "departmentOrGroup", label: "Department / Group" },
  { key: "profilePhotoUrl", label: "Profile Photograph URL" },
  { key: "existingProfileUrl", label: "Existing Profile URL" },
  { key: "sourceFiles", label: "Source File References" },
  { key: "additionalNotes", label: "Additional Notes" },
];

export function cleanRawCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\uFEFF/g, "").trim();
}

export function normalizeLookupToken(value: string): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[\s\-_.'"`()]+/g, " ")
    .trim();
}

export function normalizePhoneDigits(value: string): string {
  return String(value || "").replace(/\D+/g, "");
}

export function computeMissingFields(record: Partial<CentralCadetRecord>): string[] {
  const missing: string[] = [];
  if (!record.fatherName) missing.push("fatherName");
  if (!record.motherName) missing.push("motherName");
  if (!record.gender) missing.push("gender");
  if (!record.dateOfBirth) missing.push("dateOfBirth");
  if (!record.bloodGroup) missing.push("bloodGroup");
  if (!record.mobileNumber) missing.push("mobileNumber");
  if (!record.guardianContact) missing.push("guardianContact");
  if (!record.emailAddress) missing.push("emailAddress");
  if (!record.institution) missing.push("institution");
  if (!record.fullAddress) missing.push("fullAddress");
  if (!record.wing) missing.push("wing");
  if (!record.rank) missing.push("rank");
  if (!record.profilePhotoUrl) missing.push("profilePhotoUrl");
  return missing;
}

export function detectDuplicateFlags(records: CentralCadetRecord[]): CentralCadetRecord[] {
  const cadetNoCounts = new Map<string, number>();
  const exCadetCounts = new Map<string, number>();

  for (const r of records) {
    const cNo = cleanRawCell(r.cadetNumber).toUpperCase();
    if (cNo) cadetNoCounts.set(cNo, (cadetNoCounts.get(cNo) || 0) + 1);
    const exNo = cleanRawCell(r.exCadetNumber).toUpperCase();
    if (exNo) exCadetCounts.set(exNo, (exCadetCounts.get(exNo) || 0) + 1);
  }

  return records.map((r) => {
    const flags = new Set<string>(
      (r.duplicateFlags || []).filter(
        (f) => !f.startsWith("DUPLICATE_CADET_NUMBER") && !f.startsWith("SHARED_EX_CADET_NUMBER")
      )
    );
    const cNo = cleanRawCell(r.cadetNumber).toUpperCase();
    const exNo = cleanRawCell(r.exCadetNumber).toUpperCase();
    if (cNo && (cadetNoCounts.get(cNo) || 0) > 1) {
      flags.add(`DUPLICATE_CADET_NUMBER:${cNo}`);
    }
    if (exNo && (exCadetCounts.get(exNo) || 0) > 1) {
      flags.add(`SHARED_EX_CADET_NUMBER:${exNo}`);
    }
    return {
      ...r,
      missingFields: computeMissingFields(r),
      duplicateFlags: Array.from(flags),
    };
  });
}

export function makeDeterministicRecordId(cadetNumber: string, suffixSeed?: string): string {
  const cleanNo = cleanRawCell(cadetNumber).replace(/[^a-zA-Z0-9_-]/g, "") || "UNKNOWN";
  if (suffixSeed) {
    return `CDR-${cleanNo}-${suffixSeed}`;
  }
  return `CDR-${cleanNo}`;
}

export function maskEmailForPreview(email: string): string | null {
  const clean = cleanRawCell(email);
  if (!clean) return null;
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0) {
    return `${clean.slice(0, 2)}***`;
  }
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function autoGuessColumnMapping(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const patterns: Array<[string, RegExp]> = [
    ["cadetNumber", /^(cadet[\s._-]*no\.?|cadet[\s._-]*number|id|reg[\s._-]*no)$/i],
    ["exCadetNumber", /^(ex[\s._-]*cadet[\s._-]*no\.?|ex[\s._-]*cadet[\s._-]*number)$/i],
    ["fullName", /^(full[\s._-]*name|name|cadet[\s._-]*name)$/i],
    ["alternativeName", /^(alternative[\s._-]*name|known[\s._-]*as|alias)$/i],
    ["banglaName", /^(bangla[\s._-]*name|name[\s._-]*bn)$/i],
    ["fatherName", /^(father'?s?[\s._-]*name|father)$/i],
    ["motherName", /^(mother'?s?[\s._-]*name|mother)$/i],
    ["gender", /^(gender|sex)$/i],
    ["dateOfBirth", /^(date[\s._-]*of[\s._-]*birth|dob|birth[\s._-]*date)$/i],
    ["bloodGroup", /^(blood[\s._-]*group|blood)$/i],
    ["mobileNumber", /^(mobile[\s._-]*no\.?|mobile[\s._-]*number|mobile|phone)$/i],
    ["guardianContact", /^(guardian[\s._-]*(mobile|contact|phone)|emergency[\s._-]*contact)$/i],
    ["nidOrBirthCert", /^(nid.*|birth[\s._-]*cert.*)$/i],
    ["emailAddress", /^(email|e-?mail[\s._-]*address)$/i],
    ["batch", /^(batch|batch[\s._-]*year)$/i],
    ["wing", /^(wing|bncc[\s._-]*wing)$/i],
    ["rank", /^(rank|cadet[\s._-]*rank)$/i],
    ["currentOrFormerStatus", /^(status|rank\s*\/\s*status|current.*status)$/i],
    ["platoonResponsibility", /^(platoon[\s._-]*responsibility|responsibility|role)$/i],
    ["servicePeriod", /^(service[\s._-]*period|term)$/i],
    ["previousDesignation", /^(previous[\s._-]*designation)$/i],
    ["certificateInfo", /^(certificate.*|endorsement.*)$/i],
    ["institution", /^(institution|college|college[\s._-]*name)$/i],
    ["division", /^division$/i],
    ["district", /^district$/i],
    ["upazila", /^upazila$/i],
    ["fullAddress", /^(full[\s._-]*address|address|division\s*\/\s*district.*)$/i],
    ["departmentOrGroup", /^(department|group|department\s*\/\s*group)$/i],
    ["profilePhotoUrl", /^(photo|photo[\s._-]*file|photo[\s._-]*url|profile[\s._-]*photo.*)$/i],
    ["existingProfileUrl", /^(existing[\s._-]*profile[\s._-]*url|profile[\s._-]*url)$/i],
    ["sourceFiles", /^(source[\s._-]*files?)$/i],
    ["additionalNotes", /^(additional[\s._-]*notes.*|notes.*)$/i],
  ];

  for (const header of headers) {
    const trimmed = cleanRawCell(header);
    if (!trimmed) continue;
    for (const [targetField, regex] of patterns) {
      if (regex.test(trimmed)) {
        mapping[trimmed] = targetField;
        break;
      }
    }
  }
  return mapping;
}

export function buildRecordFromMappedRow(params: {
  rawRow: Record<string, unknown>;
  columnMapping: Record<string, string>;
  dataSource: CentralDataSource;
  importBatchId: string;
  importedBy: string;
  rowIndex: number;
}): { record: CentralCadetRecord | null; error?: string } {
  const { rawRow, columnMapping, dataSource, importBatchId, importedBy, rowIndex } = params;
  const rawImportedFields: Record<string, string> = {};
  const mapped: Record<string, string> = {};

  for (const [colName, rawVal] of Object.entries(rawRow)) {
    const cleanVal = cleanRawCell(rawVal);
    if (cleanVal) {
      rawImportedFields[colName] = cleanVal;
    }
    const targetField = columnMapping[colName];
    if (targetField && cleanVal) {
      mapped[targetField] = mapped[targetField]
        ? `${mapped[targetField]}; ${cleanVal}`
        : cleanVal;
    }
  }

  const cadetNumber = cleanRawCell(mapped.cadetNumber);
  const fullName = cleanRawCell(mapped.fullName);

  if (!cadetNumber && !fullName) {
    return { record: null, error: `Row ${rowIndex + 1}: Missing both Cadet Number and Full Name.` };
  }

  const nowIso = new Date().toISOString();
  const statusStr = cleanRawCell(mapped.currentOrFormerStatus || "");
  const isFormerCadet =
    /ex[\s-]*cadet|retired|former|অবসর|ত্যাগ/i.test(statusStr) ||
    /ex[\s-]*cadet/i.test(cleanRawCell(mapped.previousDesignation));

  const rawEmails = cleanRawCell(mapped.emailAddress)
    .split(/[;,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rawMobiles = cleanRawCell(mapped.mobileNumber)
    .split(/[;,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const usableMobiles = rawMobiles.filter((m) => m !== "####" && !/x{3,}/i.test(m));

  const rawDobs = cleanRawCell(mapped.dateOfBirth)
    .split(/[;,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const sourceFiles = cleanRawCell(mapped.sourceFiles)
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const exCadetRaw = cleanRawCell(mapped.exCadetNumber);
  const exCadetNumber =
    exCadetRaw === "-" || exCadetRaw.toUpperCase() === "NA" ? "" : exCadetRaw;

  const uniqueId = `CDR-${(cadetNumber || `ROW${rowIndex + 1}`).replace(/[^a-zA-Z0-9_-]/g, "")}-${Date.now().toString(36)}-${rowIndex}`;

  const record: CentralCadetRecord = {
    internalRecordId: uniqueId,
    cadetNumber: cadetNumber || `UNASSIGNED-${rowIndex + 1}`,
    exCadetNumber,
    claimStatus: "UNCLAIMED",
    claimedByUserId: null,
    claimedByPermanentUserId: null,
    linkedCadetProfileId: null,
    claimedAt: null,
    claimApprovedBy: null,
    claimApprovedByName: null,

    fullName: fullName || `Cadet ${cadetNumber}`,
    alternativeName: cleanRawCell(mapped.alternativeName),
    banglaName: cleanRawCell(mapped.banglaName),
    fatherName: cleanRawCell(mapped.fatherName),
    motherName: cleanRawCell(mapped.motherName),
    gender: cleanRawCell(mapped.gender),
    dateOfBirth: rawDobs[0] || "",
    allDatesOfBirth: rawDobs,
    bloodGroup: cleanRawCell(mapped.bloodGroup),
    mobileNumber: usableMobiles[0] || "",
    allMobileNumbers: rawMobiles,
    guardianContact: cleanRawCell(mapped.guardianContact),
    nidOrBirthCert: cleanRawCell(mapped.nidOrBirthCert),
    emailAddress: rawEmails[0] || "",
    allEmails: rawEmails,

    batch: cleanRawCell(mapped.batch),
    wing: cleanRawCell(mapped.wing),
    rank: cleanRawCell(mapped.rank),
    currentOrFormerStatus: statusStr,
    isFormerCadet,
    platoonResponsibility: cleanRawCell(mapped.platoonResponsibility),
    servicePeriod: cleanRawCell(mapped.servicePeriod),
    previousDesignation: cleanRawCell(mapped.previousDesignation),
    certificateInfo: cleanRawCell(mapped.certificateInfo),
    additionalServiceRecords: cleanRawCell(mapped.additionalServiceRecords),

    institution: cleanRawCell(mapped.institution),
    division: cleanRawCell(mapped.division),
    district: cleanRawCell(mapped.district),
    upazila: cleanRawCell(mapped.upazila),
    fullAddress: cleanRawCell(mapped.fullAddress),
    departmentOrGroup: cleanRawCell(mapped.departmentOrGroup),

    profilePhotoUrl: cleanRawCell(mapped.profilePhotoUrl),
    existingProfileUrl: cleanRawCell(mapped.existingProfileUrl),
    sourceFiles,
    otherDocuments: [],

    additionalNotes: cleanRawCell(mapped.additionalNotes),
    nationality: "",
    dataSource,
    importBatchId,
    importedAt: nowIso,
    importedBy,
    rawImportedFields,
    missingFields: [],
    duplicateFlags: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  record.missingFields = computeMissingFields(record);
  return { record };
}

export function previewImportBatch(
  incomingRecords: CentralCadetRecord[],
  existingRecords: CentralCadetRecord[]
): {
  newRecords: CentralCadetRecord[];
  conflicts: CadetImportConflict[];
} {
  const existingByCadetNo = new Map<string, CentralCadetRecord>();
  for (const r of existingRecords) {
    const key = cleanRawCell(r.cadetNumber).toUpperCase();
    if (key) existingByCadetNo.set(key, r);
  }

  const seenInBatch = new Set<string>();
  const newRecords: CentralCadetRecord[] = [];
  const conflicts: CadetImportConflict[] = [];

  incomingRecords.forEach((rec, idx) => {
    const key = cleanRawCell(rec.cadetNumber).toUpperCase();
    const existing = key ? existingByCadetNo.get(key) : undefined;
    if (existing) {
      conflicts.push({
        rowIndex: idx + 1,
        cadetNumber: rec.cadetNumber,
        fullName: rec.fullName,
        reason: `Cadet Number ${rec.cadetNumber} already exists in Central Database (${existing.fullName}). Existing record was NOT overwritten.`,
        existingRecordId: existing.internalRecordId,
        actionTaken: "flagged",
      });
      return;
    }
    if (key && seenInBatch.has(key)) {
      conflicts.push({
        rowIndex: idx + 1,
        cadetNumber: rec.cadetNumber,
        fullName: rec.fullName,
        reason: `Duplicate Cadet Number ${rec.cadetNumber} inside the uploaded file.`,
        actionTaken: "skipped",
      });
      return;
    }
    if (key) seenInBatch.add(key);
    newRecords.push(rec);
  });

  return { newRecords, conflicts };
}
