import {
  auth,
  collection,
  db,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from "../firebase";
import { apiFetch } from "../lib/api";
import { getServerAuthHeaders } from "../lib/auth";
import {
  ANSAR_VDP_SUBJECTS,
  AnsarVdpAiDraftQuestion,
  AnsarVdpAttemptSummary,
  AnsarVdpDifficulty,
  AnsarVdpModelTest,
  AnsarVdpOptionKey,
  AnsarVdpPublicTestMeta,
  AnsarVdpQuestion,
  AnsarVdpQuestionSource,
  AnsarVdpResult,
  AnsarVdpStartedAttempt,
  AnsarVdpSubject,
} from "../types/ansarVdp";

export interface AnsarVdpAdminOverview {
  questions: AnsarVdpQuestion[];
  tests: AnsarVdpModelTest[];
  attempts: AnsarVdpAttemptSummary[];
  subjectCounts: Array<{ subject: AnsarVdpSubject; total: number; verified: number }>;
  totalQuestions: number;
  verifiedQuestions: number;
}

export interface GenerateModelTestPayload {
  title?: string;
  subtitle?: string;
  description?: string;
  questionCount: number;
  durationMinutes: number;
  difficulty: AnsarVdpDifficulty | "mixed";
  subjects: AnsarVdpSubject[];
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  isEnabled: boolean;
  includeUnverified?: boolean;
}

async function adminApiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = await getServerAuthHeaders({
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  });
  return apiFetch(path, {
    ...init,
    headers,
    credentials: "include",
  });
}

async function mirrorQuestionToFirestore(q: AnsarVdpQuestion): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await setDoc(doc(db, "ansarVdpQuestionBank", q.id), {
      id: q.id,
      subject: q.subject,
      topic: q.topic,
      difficulty: q.difficulty,
      question: q.question,
      options: q.options,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      verified: q.verified,
      source: q.source,
      updatedAt: q.updatedAt,
    });
  } catch {
    // Non-blocking Firestore mirror; server store remains authoritative
  }
}

async function mirrorTestToFirestore(test: AnsarVdpModelTest): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await setDoc(doc(db, "ansarVdpTests", test.testId), {
      testId: test.testId,
      title: test.title,
      subtitle: test.subtitle || "Preliminary Model Test",
      description: test.description || "",
      questionCount: test.questionCount,
      durationMinutes: test.durationMinutes,
      difficulty: test.difficulty,
      subjects: test.subjects,
      randomizeQuestions: test.randomizeQuestions,
      randomizeOptions: test.randomizeOptions,
      isEnabled: test.isEnabled,
      createdAt: test.createdAt,
      updatedAt: test.updatedAt,
    });
    await setDoc(doc(db, "ansarVdpTestKeys", test.testId), {
      testId: test.testId,
      questionIds: test.questionIds,
      updatedAt: test.updatedAt,
    });
  } catch {
    // Non-blocking Firestore mirror
  }
}

export async function fetchAnsarVdpAdminOverview(): Promise<AnsarVdpAdminOverview> {
  const res = await adminApiFetch("/api/ansar-vdp/admin/overview");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Failed to load Ansar & VDP admin overview");
  }
  const overview = data as AnsarVdpAdminOverview;
  if (auth.currentUser && Array.isArray(overview.tests)) {
    for (const test of overview.tests.slice(0, 20)) {
      void mirrorTestToFirestore(test);
    }
  }
  return overview;
}

export async function createAnsarVdpQuestion(payload: {
  subject: AnsarVdpSubject;
  topic: string;
  difficulty: AnsarVdpDifficulty;
  question: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctAnswer: AnsarVdpOptionKey;
  explanation: string;
  verified: boolean;
  source?: AnsarVdpQuestionSource;
}): Promise<AnsarVdpQuestion> {
  const res = await adminApiFetch("/api/ansar-vdp/admin/questions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.question) {
    throw new Error(data?.error || "Could not add question");
  }
  void mirrorQuestionToFirestore(data.question);
  return data.question as AnsarVdpQuestion;
}

export async function updateAnsarVdpQuestion(
  id: string,
  patch: Partial<{
    subject: AnsarVdpSubject;
    topic: string;
    difficulty: AnsarVdpDifficulty;
    question: string;
    optionA: string;
    optionB: string;
    optionC: string;
    optionD: string;
    correctAnswer: AnsarVdpOptionKey;
    explanation: string;
    verified: boolean;
  }>
): Promise<AnsarVdpQuestion> {
  const res = await adminApiFetch(`/api/ansar-vdp/admin/questions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.question) {
    throw new Error(data?.error || "Could not update question");
  }
  void mirrorQuestionToFirestore(data.question);
  return data.question as AnsarVdpQuestion;
}

export async function deleteAnsarVdpQuestion(id: string): Promise<void> {
  const res = await adminApiFetch(`/api/ansar-vdp/admin/questions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Could not delete question");
  }
  if (auth.currentUser) {
    void deleteDoc(doc(db, "ansarVdpQuestionBank", id)).catch(() => {});
  }
}

export async function bulkImportAnsarVdpQuestions(
  questions: Array<Record<string, unknown>>,
  defaultSource: AnsarVdpQuestionSource = "json"
): Promise<{
  insertedCount: number;
  skippedCount: number;
  errors: Array<{ index: number; error: string }>;
  questions: AnsarVdpQuestion[];
}> {
  const res = await adminApiFetch("/api/ansar-vdp/admin/questions/bulk", {
    method: "POST",
    body: JSON.stringify({ questions, defaultSource }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Bulk import failed");
  }
  if (Array.isArray(data.questions)) {
    for (const q of data.questions.slice(0, 50)) {
      void mirrorQuestionToFirestore(q);
    }
  }
  return data;
}

export async function generateAnsarVdpAiDrafts(params: {
  subjects: AnsarVdpSubject[];
  count: number;
  difficulty: AnsarVdpDifficulty | "mixed";
  topicFocus?: string;
}): Promise<{ drafts: AnsarVdpAiDraftQuestion[]; notice: string }> {
  const res = await adminApiFetch("/api/ansar-vdp/admin/ai-generate", {
    method: "POST",
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(data?.drafts)) {
    throw new Error(data?.error || "AI draft generation failed");
  }
  return {
    drafts: data.drafts as AnsarVdpAiDraftQuestion[],
    notice: String(data.notice || ""),
  };
}

export async function generateAnsarVdpModelTest(
  payload: GenerateModelTestPayload
): Promise<AnsarVdpModelTest> {
  const res = await adminApiFetch("/api/ansar-vdp/admin/tests", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.test) {
    throw new Error(data?.error || "Failed to generate model test");
  }
  void mirrorTestToFirestore(data.test);
  return data.test as AnsarVdpModelTest;
}

export async function updateAnsarVdpModelTest(
  testId: string,
  patch: Partial<{
    title: string;
    subtitle: string;
    description: string;
    durationMinutes: number;
    isEnabled: boolean;
  }>
): Promise<AnsarVdpModelTest> {
  const res = await adminApiFetch(
    `/api/ansar-vdp/admin/tests/${encodeURIComponent(testId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.test) {
    throw new Error(data?.error || "Failed to update model test");
  }
  void mirrorTestToFirestore(data.test);
  return data.test as AnsarVdpModelTest;
}

export async function deleteAnsarVdpModelTest(testId: string): Promise<void> {
  const res = await adminApiFetch(
    `/api/ansar-vdp/admin/tests/${encodeURIComponent(testId)}`,
    {
      method: "DELETE",
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Failed to delete model test");
  }
  if (auth.currentUser) {
    void deleteDoc(doc(db, "ansarVdpTests", testId)).catch(() => {});
    void deleteDoc(doc(db, "ansarVdpTestKeys", testId)).catch(() => {});
  }
}

// =========================================================================
// PUBLIC CANDIDATE API HELPERS (No BNCC Login Required)
// =========================================================================

async function fetchPublicJsonWithRetry(
  path: string,
  init: RequestInit = {},
  attempts = 3
): Promise<{ res: Response; data: any; isJson: boolean }> {
  let lastError: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await apiFetch(path, {
        ...init,
        cache: "no-store",
      });
      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      const rawText = await res.text();
      let parsed: any = null;
      let isJson = false;
      if (rawText.trim().startsWith("{") || rawText.trim().startsWith("[") || contentType.includes("application/json")) {
        try {
          parsed = JSON.parse(rawText);
          isJson = true;
        } catch {
          parsed = null;
          isJson = false;
        }
      }

      const shouldRetry =
        i < attempts - 1 &&
        (res.status >= 500 || res.status === 429 || !isJson);
      if (!shouldRetry) {
        return { res, data: parsed ?? {}, isJson };
      }
    } catch (err) {
      lastError = err;
      if (i === attempts - 1) {
        throw err;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 450 * (i + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("Network error while loading Ansar & VDP tests");
}

function normalizeFirestoreTestMeta(raw: Record<string, any>, fallbackId: string): AnsarVdpPublicTestMeta {
  return {
    testId: String(raw?.testId || fallbackId),
    title: String(raw?.title || `মডেল টেস্ট ${fallbackId}`),
    subtitle: typeof raw?.subtitle === "string" ? raw.subtitle : "Preliminary Model Test",
    description:
      typeof raw?.description === "string"
        ? raw.description
        : "অনলাইনে অনুশীলনমূলক MCQ পরীক্ষায় অংশগ্রহণ করুন।",
    questionCount: Number(raw?.questionCount) || 20,
    durationMinutes: Number(raw?.durationMinutes) || 20,
    difficulty: (raw?.difficulty as AnsarVdpPublicTestMeta["difficulty"]) || "mixed",
    subjects: Array.isArray(raw?.subjects) ? raw.subjects : [...ANSAR_VDP_SUBJECTS],
    randomizeQuestions: raw?.randomizeQuestions !== false,
    randomizeOptions: raw?.randomizeOptions !== false,
    isEnabled: raw?.isEnabled !== false,
    createdAt: String(raw?.createdAt || new Date().toISOString()),
  };
}

export async function fetchPublicAnsarVdpTests(): Promise<AnsarVdpPublicTestMeta[]> {
  let apiFailureMsg = "";
  try {
    const { res, data, isJson } = await fetchPublicJsonWithRetry("/api/ansar-vdp/public/tests");
    if (res.ok && isJson && Array.isArray(data?.tests)) {
      return data.tests as AnsarVdpPublicTestMeta[];
    }
    apiFailureMsg = typeof data?.error === "string" ? data.error : "";
  } catch (err: any) {
    apiFailureMsg = err?.message || "";
  }

  // Fallback to Firestore ansarVdpTests when the Express endpoint is unreachable or non-JSON
  try {
    const snap = await getDocs(
      query(collection(db, "ansarVdpTests"), where("isEnabled", "==", true))
    );
    const firestoreTests = snap.docs
      .map((d) => normalizeFirestoreTestMeta(d.data() as Record<string, any>, d.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (firestoreTests.length > 0) {
      return firestoreTests;
    }
  } catch {
    // Fall through to error handling below
  }

  throw new Error(
    apiFailureMsg ||
      "মডেল টেস্ট তালিকা লোড করা যায়নি। অনুগ্রহ করে কিছুক্ষণ পর পুনরায় চেষ্টা করুন (Could not load Ansar & VDP tests)।"
  );
}

export async function fetchPublicAnsarVdpTestMeta(
  testId: string,
  preview = false
): Promise<AnsarVdpPublicTestMeta> {
  const querySuffix = preview ? "?preview=1" : "";
  const headers = preview ? await getServerAuthHeaders() : undefined;
  let apiFailureMsg = "";

  try {
    const { res, data, isJson } = await fetchPublicJsonWithRetry(
      `/api/ansar-vdp/public/tests/${encodeURIComponent(testId)}${querySuffix}`,
      headers ? { headers } : {}
    );
    if (res.ok && isJson && data?.test) {
      return data.test as AnsarVdpPublicTestMeta;
    }
    apiFailureMsg = typeof data?.error === "string" ? data.error : "";
    if (res.status === 403 || res.status === 404) {
      if (isJson && apiFailureMsg) {
        throw new Error(apiFailureMsg);
      }
    }
  } catch (err: any) {
    if (err instanceof Error && err.message === apiFailureMsg && apiFailureMsg) {
      throw err;
    }
    apiFailureMsg = err?.message || apiFailureMsg;
  }

  if (!preview) {
    try {
      const snap = await getDoc(doc(db, "ansarVdpTests", testId));
      if (snap.exists()) {
        const meta = normalizeFirestoreTestMeta(snap.data() as Record<string, any>, snap.id);
        if (meta.isEnabled) {
          return meta;
        }
      }
    } catch {
      // Fall through
    }
  }

  throw new Error(apiFailureMsg || "Model test not found or unavailable");
}

export async function startPublicAnsarVdpAttempt(
  testId: string,
  candidateName: string,
  preview = false
): Promise<AnsarVdpStartedAttempt> {
  const headers = preview
    ? await getServerAuthHeaders({ "Content-Type": "application/json" })
    : { "Content-Type": "application/json" };
  const res = await apiFetch(
    `/api/ansar-vdp/public/tests/${encodeURIComponent(testId)}/start`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ candidateName, preview }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.attemptId) {
    throw new Error(data?.error || "Could not start examination");
  }
  return data as AnsarVdpStartedAttempt;
}

export async function resumePublicAnsarVdpAttempt(
  attemptId: string,
  attemptToken: string
): Promise<AnsarVdpStartedAttempt> {
  const res = await apiFetch(
    `/api/ansar-vdp/public/attempts/${encodeURIComponent(attemptId)}`,
    {
      headers: {
        "x-attempt-token": attemptToken,
      },
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.attemptId) {
    throw new Error(data?.error || "Could not resume attempt");
  }
  return data as AnsarVdpStartedAttempt;
}

export async function savePublicAnsarVdpAnswer(
  attemptId: string,
  attemptToken: string,
  questionId: string,
  selectedAnswer: AnsarVdpOptionKey | ""
): Promise<{ autoSubmitted?: boolean; result?: AnsarVdpResult }> {
  const res = await apiFetch(
    `/api/ansar-vdp/public/attempts/${encodeURIComponent(attemptId)}/answer`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-attempt-token": attemptToken,
      },
      body: JSON.stringify({ questionId, selectedAnswer }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 409) {
    throw new Error(data?.error || "Failed to save answer");
  }
  return data;
}

export async function submitPublicAnsarVdpAttempt(
  attemptId: string,
  attemptToken: string,
  answers: Record<string, AnsarVdpOptionKey>,
  isAutoSubmit = false
): Promise<AnsarVdpResult> {
  const res = await apiFetch(
    `/api/ansar-vdp/public/attempts/${encodeURIComponent(attemptId)}/submit`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-attempt-token": attemptToken,
      },
      body: JSON.stringify({ answers, isAutoSubmit }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.result) {
    throw new Error(data?.error || "Failed to submit examination");
  }
  return data.result as AnsarVdpResult;
}

// =========================================================================
// CSV & JSON IMPORT PARSING HELPERS
// =========================================================================

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseAnsarVdpImportText(
  rawText: string,
  format: "csv" | "json"
): { rows: Array<Record<string, unknown>>; source: AnsarVdpQuestionSource } {
  const clean = rawText.replace(/^\uFEFF/, "").trim();
  if (!clean) {
    throw new Error("ফাইল বা ইনপুট খালি রয়েছে।");
  }

  if (format === "json") {
    const parsed = JSON.parse(clean);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.questions)
      ? parsed.questions
      : null;
    if (!arr) {
      throw new Error("JSON অবশ্যই একটি Array অথবা { questions: [...] } হতে হবে।");
    }
    return { rows: arr, source: "json" };
  }

  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error("CSV ফাইলে হেডার লাইন এবং অন্তত ১টি প্রশ্নের সারি থাকতে হবে।");
  }
  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const rows: Array<Record<string, unknown>> = [];

  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const map: Record<string, string> = {};
    headers.forEach((h, idx) => {
      map[h] = cells[idx] ?? "";
    });
    rows.push({
      subject: map.subject || map["বিষয়"] || ANSAR_VDP_SUBJECTS[0],
      topic: map.topic || map["টপিক"] || "",
      difficulty: map.difficulty || "medium",
      question: map.question || map["প্রশ্ন"] || "",
      optionA: map.optiona || map.option_a || map.a || "",
      optionB: map.optionb || map.option_b || map.b || "",
      optionC: map.optionc || map.option_c || map.c || "",
      optionD: map.optiond || map.option_d || map.d || "",
      correctAnswer: map.correctanswer || map.correct_answer || map.answer || "",
      explanation: map.explanation || map["ব্যাখ্যা"] || "",
      verified:
        String(map.verified || "true").toLowerCase() !== "false" &&
        String(map.verified || "true") !== "0",
    });
  }

  return { rows, source: "csv" };
}
