import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { GoogleGenAI } from "@google/genai";
import { ANSAR_VDP_SEED_QUESTIONS } from "../data/ansarVdpSeedQuestions";
import {
  ANSAR_VDP_SUBJECTS,
  AnsarVdpAiDraftQuestion,
  AnsarVdpAttemptSummary,
  AnsarVdpDifficulty,
  AnsarVdpModelTest,
  AnsarVdpOptionItem,
  AnsarVdpOptionKey,
  AnsarVdpPublicTestMeta,
  AnsarVdpQuestion,
  AnsarVdpQuestionSource,
  AnsarVdpResult,
  AnsarVdpReviewItem,
  AnsarVdpSanitizedQuestion,
  AnsarVdpSubject,
  AnsarVdpSubjectBreakdown,
} from "../types/ansarVdp";

interface StoredAttemptRecord {
  attemptId: string;
  attemptToken: string;
  testId: string;
  testTitle: string;
  candidateName: string;
  status: "in_progress" | "submitted" | "auto_submitted";
  questionIds: string[];
  optionMaps: Record<string, Record<AnsarVdpOptionKey, AnsarVdpOptionKey>>;
  answers: Record<string, AnsarVdpOptionKey>;
  startedAt: string;
  expiresAt: string;
  submittedAt?: string;
  result?: AnsarVdpResult;
}

interface AnsarVdpStore {
  nextTestSeq: number;
  questions: AnsarVdpQuestion[];
  tests: AnsarVdpModelTest[];
  attempts: StoredAttemptRecord[];
}

export interface RegisterAnsarVdpRoutesParams {
  app: express.Express;
  dataRootDir: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  resolveRequestSession: (req: express.Request) => Promise<{
    id: string;
    uid?: string;
    name?: string;
    email?: string;
    role: string;
  } | null>;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  examAdminRoles: string[];
  getAiClient: () => GoogleGenAI;
  activeGeminiModel: string;
  schemaType: any;
}

const VALID_OPTION_KEYS: AnsarVdpOptionKey[] = ["A", "B", "C", "D"];
const VALID_DIFFICULTIES: AnsarVdpDifficulty[] = ["easy", "medium", "hard"];
const VALID_SOURCES: AnsarVdpQuestionSource[] = [
  "manual",
  "csv",
  "json",
  "gemini_ai",
  "curated_seed",
];

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function normalizeSubject(raw: unknown): AnsarVdpSubject | null {
  const val = String(raw || "").trim();
  if ((ANSAR_VDP_SUBJECTS as readonly string[]).includes(val)) {
    return val as AnsarVdpSubject;
  }
  const lower = val.toLowerCase();
  const aliasMap: Record<string, AnsarVdpSubject> = {
    bangla: "বাংলা",
    bengali: "বাংলা",
    english: "English",
    math: "গণিত",
    mathematics: "গণিত",
    gk: "সাধারণ জ্ঞান",
    "general knowledge": "সাধারণ জ্ঞান",
    "bangladesh affairs": "বাংলাদেশ বিষয়াবলি",
    "international affairs": "আন্তর্জাতিক বিষয়াবলি",
    ict: "ICT",
    computer: "ICT",
    "ansar & vdp": "আনসার ও ভিডিপি বিষয়াবলি",
    "ansar vdp": "আনসার ও ভিডিপি বিষয়াবলি",
    "ansar and vdp": "আনসার ও ভিডিপি বিষয়াবলি",
    "mental ability": "মানসিক দক্ষতা",
    iq: "মানসিক দক্ষতা",
  };
  return aliasMap[lower] || null;
}

function normalizeDifficulty(raw: unknown): AnsarVdpDifficulty {
  const lower = String(raw || "medium").trim().toLowerCase();
  if (lower === "easy" || lower === "সহজ") return "easy";
  if (lower === "hard" || lower === "কঠিন") return "hard";
  return "medium";
}

function normalizeOptionKey(raw: unknown): AnsarVdpOptionKey | null {
  const upper = String(raw || "").trim().toUpperCase();
  if (upper === "A" || upper === "1" || upper === "ক") return "A";
  if (upper === "B" || upper === "2" || upper === "খ") return "B";
  if (upper === "C" || upper === "3" || upper === "গ") return "C";
  if (upper === "D" || upper === "4" || upper === "ঘ") return "D";
  return null;
}

function formatTestCode(seq: number): string {
  return `AVD-${String(seq).padStart(4, "0")}`;
}

function buildInitialStore(): AnsarVdpStore {
  const nowIso = new Date().toISOString();
  const seedQuestions = ANSAR_VDP_SEED_QUESTIONS.map((q) => ({ ...q }));
  // Pick 20 balanced seed questions across the 9 subjects for starter AVD-0001
  const starterIds: string[] = [];
  for (const subject of ANSAR_VDP_SUBJECTS) {
    const matches = seedQuestions.filter((q) => q.subject === subject).slice(0, 2);
    for (const m of matches) {
      starterIds.push(m.id);
    }
  }
  for (const q of seedQuestions) {
    if (starterIds.length >= 20) break;
    if (!starterIds.includes(q.id)) starterIds.push(q.id);
  }

  const starterTest: AnsarVdpModelTest = {
    testId: "AVD-0001",
    title: "আনসার ও ভিডিপি উপজেলা প্রশিক্ষক প্রস্তুতি — মডেল টেস্ট ০১",
    subtitle: "Preliminary Model Test (Practice Set)",
    description:
      "৯টি নির্ধারিত বিষয়ের সমন্বয়ে অনুশীলনমূলক প্রাথমিক মডেল টেস্ট।",
    questionCount: starterIds.length,
    durationMinutes: 20,
    difficulty: "mixed",
    subjects: [...ANSAR_VDP_SUBJECTS],
    randomizeQuestions: true,
    randomizeOptions: true,
    isEnabled: true,
    questionIds: starterIds,
    createdBy: "system_seed",
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    nextTestSeq: 2,
    questions: seedQuestions,
    tests: [starterTest],
    attempts: [],
  };
}

export function registerAnsarVdpRoutes({
  app,
  dataRootDir,
  requireAuth,
  resolveRequestSession,
  rateLimit,
  verifySameOriginMutation,
  safeCleanText,
  examAdminRoles,
  getAiClient,
  activeGeminiModel,
  schemaType,
}: RegisterAnsarVdpRoutesParams): void {
  const storeFile = path.join(dataRootDir, "ansar-vdp.json");

  function readStore(): AnsarVdpStore {
    try {
      if (!fs.existsSync(storeFile)) {
        const seeded = buildInitialStore();
        writeStore(seeded);
        return seeded;
      }
      const raw = fs.readFileSync(storeFile, "utf8");
      const parsed = JSON.parse(raw);
      const questions = Array.isArray(parsed?.questions) ? parsed.questions : [];
      const tests = Array.isArray(parsed?.tests) ? parsed.tests : [];
      const attempts = Array.isArray(parsed?.attempts) ? parsed.attempts : [];
      const maxSeq = tests.reduce((acc: number, t: any) => {
        const m = String(t?.testId || "").match(/^AVD-(\d+)$/);
        return m ? Math.max(acc, Number(m[1])) : acc;
      }, 0);
      const nextTestSeq = Math.max(Number(parsed?.nextTestSeq) || 1, maxSeq + 1);
      return { nextTestSeq, questions, tests, attempts };
    } catch {
      const seeded = buildInitialStore();
      writeStore(seeded);
      return seeded;
    }
  }

  function writeStore(store: AnsarVdpStore): void {
    fs.mkdirSync(dataRootDir, { recursive: true });
    const trimmed: AnsarVdpStore = {
      ...store,
      attempts: store.attempts.slice(-2000),
    };
    fs.writeFileSync(storeFile, JSON.stringify(trimmed, null, 2), "utf8");
  }

  function sanitizeTestMeta(test: AnsarVdpModelTest): AnsarVdpPublicTestMeta {
    return {
      testId: test.testId,
      title: test.title,
      subtitle: test.subtitle || "Preliminary Model Test",
      description:
        test.description ||
        "অনলাইনে অনুশীলনমূলক MCQ পরীক্ষায় অংশগ্রহণ করুন।",
      questionCount: test.questionCount,
      durationMinutes: test.durationMinutes,
      difficulty: test.difficulty,
      subjects: test.subjects,
      randomizeQuestions: test.randomizeQuestions,
      randomizeOptions: test.randomizeOptions,
      isEnabled: test.isEnabled,
      createdAt: test.createdAt,
    };
  }

  function sanitizeQuestionForDisplay(
    q: AnsarVdpQuestion,
    order: number,
    optionMap?: Record<AnsarVdpOptionKey, AnsarVdpOptionKey>
  ): AnsarVdpSanitizedQuestion {
    const origByKey = new Map<AnsarVdpOptionKey, string>();
    for (const opt of q.options) {
      origByKey.set(opt.key, opt.text);
    }

    const remappedOptions: AnsarVdpOptionItem[] = VALID_OPTION_KEYS.map((displayKey) => {
      const origKey = optionMap ? optionMap[displayKey] : displayKey;
      return {
        key: displayKey,
        text: origByKey.get(origKey) || "",
      };
    });

    return {
      id: q.id,
      order,
      subject: q.subject,
      topic: q.topic,
      difficulty: q.difficulty,
      question: q.question,
      options: remappedOptions,
    };
  }

  function getAttemptQuestions(
    attempt: StoredAttemptRecord,
    questionMap: Map<string, AnsarVdpQuestion>
  ): AnsarVdpSanitizedQuestion[] {
    const out: AnsarVdpSanitizedQuestion[] = [];
    attempt.questionIds.forEach((qid, idx) => {
      const q = questionMap.get(qid);
      if (!q) return;
      out.push(sanitizeQuestionForDisplay(q, idx + 1, attempt.optionMaps[qid]));
    });
    return out;
  }

  function finalizeAttempt(
    attempt: StoredAttemptRecord,
    test: AnsarVdpModelTest,
    questionMap: Map<string, AnsarVdpQuestion>,
    mode: "submitted" | "auto_submitted"
  ): AnsarVdpResult {
    if (attempt.result && attempt.status !== "in_progress") {
      return attempt.result;
    }

    const nowIso = new Date().toISOString();
    const startMs = new Date(attempt.startedAt).getTime();
    const endMs =
      mode === "auto_submitted"
        ? Math.min(Date.now(), new Date(attempt.expiresAt).getTime())
        : Date.now();
    const maxSec = Math.max(60, test.durationMinutes * 60);
    const timeTakenSeconds = Math.min(
      maxSec,
      Math.max(1, Math.round((endMs - startMs) / 1000))
    );

    let correctAnswers = 0;
    let incorrectAnswers = 0;
    let unansweredQuestions = 0;

    const subjectTracker = new Map<
      AnsarVdpSubject,
      { total: number; correct: number; wrong: number; unanswered: number }
    >();
    const reviewItems: AnsarVdpReviewItem[] = [];

    attempt.questionIds.forEach((qid, idx) => {
      const q = questionMap.get(qid);
      if (!q) return;
      const optionMap = attempt.optionMaps[qid];
      const sanitized = sanitizeQuestionForDisplay(q, idx + 1, optionMap);

      const selectedDisplayKey = (attempt.answers[qid] || "") as AnsarVdpOptionKey | "";
      const selectedOriginalKey =
        selectedDisplayKey && optionMap
          ? optionMap[selectedDisplayKey]
          : selectedDisplayKey;

      let correctDisplayKey: AnsarVdpOptionKey = q.correctAnswer;
      if (optionMap) {
        const entry = (Object.entries(optionMap) as Array<
          [AnsarVdpOptionKey, AnsarVdpOptionKey]
        >).find(([, orig]) => orig === q.correctAnswer);
        if (entry) correctDisplayKey = entry[0];
      }

      let status: AnsarVdpReviewItem["status"] = "unanswered";
      let isCorrect = false;
      if (!selectedDisplayKey) {
        unansweredQuestions++;
      } else if (selectedOriginalKey === q.correctAnswer) {
        status = "correct";
        isCorrect = true;
        correctAnswers++;
      } else {
        status = "wrong";
        incorrectAnswers++;
      }

      const subjStats = subjectTracker.get(q.subject) || {
        total: 0,
        correct: 0,
        wrong: 0,
        unanswered: 0,
      };
      subjStats.total++;
      if (status === "correct") subjStats.correct++;
      else if (status === "wrong") subjStats.wrong++;
      else subjStats.unanswered++;
      subjectTracker.set(q.subject, subjStats);

      reviewItems.push({
        questionId: q.id,
        order: idx + 1,
        subject: q.subject,
        topic: q.topic,
        difficulty: q.difficulty,
        question: q.question,
        options: sanitized.options,
        selectedAnswer: selectedDisplayKey,
        correctAnswer: correctDisplayKey,
        isCorrect,
        status,
        explanation: q.explanation || "",
      });
    });

    const totalQuestions = reviewItems.length;
    const obtainedMarks = correctAnswers;
    const percentage =
      totalQuestions > 0
        ? Number(((obtainedMarks / totalQuestions) * 100).toFixed(2))
        : 0;

    const subjectBreakdown: AnsarVdpSubjectBreakdown[] = ANSAR_VDP_SUBJECTS.filter((s) =>
      subjectTracker.has(s)
    ).map((subject) => {
      const st = subjectTracker.get(subject)!;
      return {
        subject,
        total: st.total,
        correct: st.correct,
        wrong: st.wrong,
        unanswered: st.unanswered,
        percentage:
          st.total > 0 ? Number(((st.correct / st.total) * 100).toFixed(1)) : 0,
      };
    });

    const result: AnsarVdpResult = {
      attemptId: attempt.attemptId,
      testId: attempt.testId,
      testTitle: test.title,
      candidateName: attempt.candidateName,
      status: mode,
      totalQuestions,
      correctAnswers,
      incorrectAnswers,
      unansweredQuestions,
      obtainedMarks,
      totalMarks: totalQuestions,
      percentage,
      timeTakenSeconds,
      startedAt: attempt.startedAt,
      submittedAt: nowIso,
      subjectBreakdown,
      reviewItems,
    };

    attempt.status = mode;
    attempt.submittedAt = nowIso;
    attempt.result = result;
    return result;
  }

  function validateQuestionInput(
    raw: any,
    actor: string,
    defaultSource: AnsarVdpQuestionSource = "manual"
  ): { question?: AnsarVdpQuestion; error?: string } {
    const subject = normalizeSubject(raw?.subject);
    if (!subject) {
      return { error: `Invalid subject "${String(raw?.subject || "")}"` };
    }

    const questionText = safeCleanText(raw?.question, 2000);
    if (!questionText) {
      return { error: "Question stem is required" };
    }

    let optA = "";
    let optB = "";
    let optC = "";
    let optD = "";

    if (Array.isArray(raw?.options)) {
      const byKey = new Map<string, string>();
      raw.options.forEach((o: any, i: number) => {
        const k = normalizeOptionKey(o?.key) || VALID_OPTION_KEYS[i];
        if (k) byKey.set(k, safeCleanText(o?.text ?? o, 600));
      });
      optA = byKey.get("A") || "";
      optB = byKey.get("B") || "";
      optC = byKey.get("C") || "";
      optD = byKey.get("D") || "";
    } else {
      optA = safeCleanText(raw?.optionA ?? raw?.A, 600);
      optB = safeCleanText(raw?.optionB ?? raw?.B, 600);
      optC = safeCleanText(raw?.optionC ?? raw?.C, 600);
      optD = safeCleanText(raw?.optionD ?? raw?.D, 600);
    }

    if (!optA || !optB || !optC || !optD) {
      return { error: "All 4 MCQ options (A, B, C, D) are required" };
    }

    const correctAnswer = normalizeOptionKey(raw?.correctAnswer);
    if (!correctAnswer) {
      return { error: "correctAnswer must be A, B, C, or D" };
    }

    const difficulty = normalizeDifficulty(raw?.difficulty);
    const topic = safeCleanText(raw?.topic || subject, 180) || subject;
    const explanation = safeCleanText(raw?.explanation || "", 2000);
    const sourceRaw = String(raw?.source || defaultSource).trim() as AnsarVdpQuestionSource;
    const source = VALID_SOURCES.includes(sourceRaw) ? sourceRaw : defaultSource;
    const verified = Boolean(raw?.verified);
    const nowIso = new Date().toISOString();

    return {
      question: {
        id:
          safeCleanText(raw?.id, 128) ||
          `avd_q_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        subject,
        topic,
        difficulty,
        question: questionText,
        options: [
          { key: "A", text: optA },
          { key: "B", text: optB },
          { key: "C", text: optC },
          { key: "D", text: optD },
        ],
        correctAnswer,
        explanation,
        verified,
        source,
        createdBy: actor,
        createdAt: safeCleanText(raw?.createdAt, 64) || nowIso,
        updatedAt: nowIso,
      },
    };
  }

  // =========================================================================
  // ADMIN ROUTES (Protected by examAdminRoles)
  // =========================================================================

  app.get("/api/ansar-vdp/admin/overview", requireAuth(examAdminRoles), (_req, res) => {
    const store = readStore();
    const subjectCounts = ANSAR_VDP_SUBJECTS.map((subject) => {
      const matching = store.questions.filter((q) => q.subject === subject);
      return {
        subject,
        total: matching.length,
        verified: matching.filter((q) => q.verified).length,
      };
    });

    const attemptsCountByTest = new Map<string, number>();
    for (const att of store.attempts) {
      attemptsCountByTest.set(
        att.testId,
        (attemptsCountByTest.get(att.testId) || 0) + 1
      );
    }

    const tests = store.tests.map((t) => ({
      ...t,
      attemptCount: attemptsCountByTest.get(t.testId) || 0,
    }));

    const attempts: AnsarVdpAttemptSummary[] = store.attempts
      .slice()
      .reverse()
      .slice(0, 150)
      .map((a) => ({
        attemptId: a.attemptId,
        testId: a.testId,
        testTitle: a.testTitle,
        candidateName: a.candidateName,
        status: a.status,
        totalQuestions: a.result?.totalQuestions || a.questionIds.length,
        correctAnswers: a.result?.correctAnswers || 0,
        incorrectAnswers: a.result?.incorrectAnswers || 0,
        unansweredQuestions: a.result?.unansweredQuestions || 0,
        obtainedMarks: a.result?.obtainedMarks || 0,
        percentage: a.result?.percentage || 0,
        timeTakenSeconds: a.result?.timeTakenSeconds || 0,
        startedAt: a.startedAt,
        submittedAt: a.submittedAt,
      }));

    return res.json({
      questions: store.questions,
      tests,
      attempts,
      subjectCounts,
      totalQuestions: store.questions.length,
      verifiedQuestions: store.questions.filter((q) => q.verified).length,
    });
  });

  app.post(
    "/api/ansar-vdp/admin/questions",
    rateLimit(10 * 60 * 1000, 120),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const actorLabel = String(actor?.name || actor?.email || actor?.id || "Admin");
      const { question, error } = validateQuestionInput(req.body, actorLabel, "manual");
      if (!question || error) {
        return res.status(400).json({ error: error || "Invalid question payload" });
      }
      const store = readStore();
      store.questions.unshift(question);
      writeStore(store);
      return res.status(201).json({ success: true, question });
    }
  );

  app.post(
    "/api/ansar-vdp/admin/questions/bulk",
    rateLimit(10 * 60 * 1000, 40),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const actorLabel = String(actor?.name || actor?.email || actor?.id || "Admin");
      const items = Array.isArray(req.body?.questions) ? req.body.questions : [];
      const defaultSource = (req.body?.defaultSource || "json") as AnsarVdpQuestionSource;
      if (items.length === 0) {
        return res.status(400).json({ error: "questions array is required" });
      }
      if (items.length > 500) {
        return res.status(400).json({ error: "Maximum 500 questions per bulk import" });
      }

      const store = readStore();
      const inserted: AnsarVdpQuestion[] = [];
      const errors: Array<{ index: number; error: string }> = [];

      items.forEach((raw: any, index: number) => {
        const parsed = validateQuestionInput(raw, actorLabel, defaultSource);
        if (parsed.question) {
          inserted.push(parsed.question);
        } else {
          errors.push({ index: index + 1, error: parsed.error || "Invalid row" });
        }
      });

      if (inserted.length > 0) {
        store.questions.unshift(...inserted);
        writeStore(store);
      }

      return res.status(inserted.length > 0 ? 201 : 400).json({
        success: inserted.length > 0,
        insertedCount: inserted.length,
        skippedCount: errors.length,
        errors: errors.slice(0, 25),
        questions: inserted,
      });
    }
  );

  app.patch(
    "/api/ansar-vdp/admin/questions/:id",
    rateLimit(10 * 60 * 1000, 120),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.questions.findIndex((q) => q.id === id);
      if (idx < 0) {
        return res.status(404).json({ error: "Question not found" });
      }

      const current = store.questions[idx];
      if (
        typeof req.body?.verified === "boolean" &&
        Object.keys(req.body || {}).length === 1
      ) {
        store.questions[idx] = {
          ...current,
          verified: req.body.verified,
          updatedAt: new Date().toISOString(),
        };
        writeStore(store);
        return res.json({ success: true, question: store.questions[idx] });
      }

      const merged = {
        ...current,
        ...req.body,
        id: current.id,
        createdAt: current.createdAt,
        createdBy: current.createdBy,
      };
      const { question, error } = validateQuestionInput(
        merged,
        current.createdBy,
        current.source
      );
      if (!question || error) {
        return res.status(400).json({ error: error || "Invalid question update" });
      }
      question.id = current.id;
      question.createdAt = current.createdAt;
      question.updatedAt = new Date().toISOString();

      store.questions[idx] = question;
      writeStore(store);
      return res.json({ success: true, question });
    }
  );

  app.delete(
    "/api/ansar-vdp/admin/questions/:id",
    rateLimit(10 * 60 * 1000, 120),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const next = store.questions.filter((q) => q.id !== id);
      if (next.length === store.questions.length) {
        return res.status(404).json({ error: "Question not found" });
      }
      store.questions = next;
      writeStore(store);
      return res.json({ success: true });
    }
  );

  // Gemini AI Draft Question Generator (Strictly enters review state, never auto-verified)
  app.post(
    "/api/ansar-vdp/admin/ai-generate",
    rateLimit(10 * 60 * 1000, 20),
    requireAuth(examAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const rawSubjects = Array.isArray(req.body?.subjects) ? req.body.subjects : [];
      const subjects = rawSubjects
        .map(normalizeSubject)
        .filter((s): s is AnsarVdpSubject => Boolean(s));
      const targetSubjects =
        subjects.length > 0 ? subjects : [...ANSAR_VDP_SUBJECTS];

      const requestedCount = Math.min(30, Math.max(1, Number(req.body?.count) || 10));
      const difficultyInput = String(req.body?.difficulty || "mixed").toLowerCase();
      const topicFocus = safeCleanText(req.body?.topicFocus || "", 180);

      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY সার্ভার পরিবেশে সেট করা নেই। অনুগ্রহ করে ম্যানুয়ালি বা CSV/JSON আপলোডের মাধ্যমে প্রশ্ন যোগ করুন।",
          code: "AI_UNAVAILABLE",
        });
      }

      try {
        const prompt = `Generate ${requestedCount} original, high-accuracy MCQ practice questions for Bangladesh Ansar & VDP Upazila Instructor Preliminary Examination preparation.

Selected Subjects (distribute evenly across these exact subject names):
${targetSubjects.map((s) => `- ${s}`).join("\n")}

Difficulty: ${difficultyInput === "mixed" ? "balanced mix of easy, medium, hard" : difficultyInput}
${topicFocus ? `Optional Topic Focus: ${topicFocus}` : ""}

CRITICAL RULES:
1. Every question MUST be an original practice item. NEVER claim, imply, or label any question as an official previous-year question or real exam leak.
2. For the subject "English", write the question, options, and explanation in clear English. For all other subjects, write in accurate Unicode Bengali (or standard technical terms where appropriate).
3. Ensure factual accuracy for Bangladesh affairs, history, Constitution, ICT, Math, and Bangladesh Ansar & VDP fundamentals (founded 12 Feb 1948, VDP 5 Jan 1976, Ministry of Home Affairs, Academy at Safipur, Kaliakoir, Gazipur, motto "শান্তি, শৃঙ্খলা, উন্নয়ন, নিরাপত্তা").
4. Each question must have 4 distinct, unambiguous options (optionA, optionB, optionC, optionD), exactly one correctAnswer ("A" | "B" | "C" | "D"), and a concise, accurate explanation.`;

        const response = await getAiClient().models.generateContent({
          model: activeGeminiModel,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: schemaType.OBJECT,
              properties: {
                questions: {
                  type: schemaType.ARRAY,
                  items: {
                    type: schemaType.OBJECT,
                    properties: {
                      subject: {
                        type: schemaType.STRING,
                        enum: [...ANSAR_VDP_SUBJECTS],
                      },
                      topic: { type: schemaType.STRING },
                      difficulty: {
                        type: schemaType.STRING,
                        enum: ["easy", "medium", "hard"],
                      },
                      question: { type: schemaType.STRING },
                      optionA: { type: schemaType.STRING },
                      optionB: { type: schemaType.STRING },
                      optionC: { type: schemaType.STRING },
                      optionD: { type: schemaType.STRING },
                      correctAnswer: {
                        type: schemaType.STRING,
                        enum: ["A", "B", "C", "D"],
                      },
                      explanation: { type: schemaType.STRING },
                    },
                    required: [
                      "subject",
                      "topic",
                      "difficulty",
                      "question",
                      "optionA",
                      "optionB",
                      "optionC",
                      "optionD",
                      "correctAnswer",
                      "explanation",
                    ],
                  },
                },
              },
              required: ["questions"],
            },
          },
        });

        const parsed = response.text ? JSON.parse(response.text.trim()) : null;
        const rawList = Array.isArray(parsed?.questions) ? parsed.questions : [];
        const drafts: AnsarVdpAiDraftQuestion[] = [];

        for (const item of rawList) {
          const subject = normalizeSubject(item?.subject) || targetSubjects[0];
          const correct = normalizeOptionKey(item?.correctAnswer);
          const qText = safeCleanText(item?.question, 2000);
          const oA = safeCleanText(item?.optionA, 600);
          const oB = safeCleanText(item?.optionB, 600);
          const oC = safeCleanText(item?.optionC, 600);
          const oD = safeCleanText(item?.optionD, 600);
          if (!qText || !oA || !oB || !oC || !oD || !correct) continue;

          drafts.push({
            tempId: `ai_draft_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            subject,
            topic: safeCleanText(item?.topic || subject, 180) || subject,
            difficulty: normalizeDifficulty(item?.difficulty),
            question: qText,
            options: [
              { key: "A", text: oA },
              { key: "B", text: oB },
              { key: "C", text: oC },
              { key: "D", text: oD },
            ],
            correctAnswer: correct,
            explanation: safeCleanText(item?.explanation || "", 2000),
            verified: false,
            source: "gemini_ai",
          });
        }

        if (drafts.length === 0) {
          return res.status(502).json({
            error: "AI থেকে মানসম্মত প্রশ্ন পাওয়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।",
          });
        }

        return res.json({
          success: true,
          drafts,
          notice:
            "এগুলো AI-প্রস্তুতকৃত অনুশীলন প্রশ্ন (Practice Questions)। প্রশ্নব্যাংকে যুক্ত করার আগে যাচাই ও অনুমোদন করুন।",
        });
      } catch (err) {
        console.error(
          "Ansar & VDP AI question generation failed:",
          err instanceof Error ? err.message : "unknown"
        );
        return res.status(502).json({
          error: "AI প্রশ্ন তৈরিতে সাময়িক সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।",
        });
      }
    }
  );

  // Automatic Model Test Generator
  app.post(
    "/api/ansar-vdp/admin/tests",
    rateLimit(10 * 60 * 1000, 40),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const actorLabel = String(actor?.name || actor?.email || actor?.id || "Admin");
      const store = readStore();

      const requestedCount = Number(req.body?.questionCount) || 20;
      const durationMinutes = Math.min(180, Math.max(5, Number(req.body?.durationMinutes) || 20));
      const difficultyRaw = String(req.body?.difficulty || "mixed").toLowerCase();
      const difficulty: AnsarVdpModelTest["difficulty"] =
        difficultyRaw === "mixed"
          ? "mixed"
          : (VALID_DIFFICULTIES.includes(difficultyRaw as AnsarVdpDifficulty)
              ? (difficultyRaw as AnsarVdpDifficulty)
              : "mixed");

      const selectedSubjectsRaw = Array.isArray(req.body?.subjects)
        ? req.body.subjects
        : [];
      const subjects = selectedSubjectsRaw
        .map(normalizeSubject)
        .filter((s): s is AnsarVdpSubject => Boolean(s));
      const targetSubjects =
        subjects.length > 0 ? subjects : [...ANSAR_VDP_SUBJECTS];

      const randomizeQuestions = req.body?.randomizeQuestions !== false;
      const randomizeOptions = req.body?.randomizeOptions !== false;
      const isEnabled = req.body?.isEnabled !== false;
      const includeUnverified = req.body?.includeUnverified === true;

      const explicitIds: string[] = Array.isArray(req.body?.questionIds)
        ? req.body.questionIds.map(String)
        : [];

      let chosenQuestions: AnsarVdpQuestion[] = [];
      if (explicitIds.length > 0) {
        const qMap = new Map(store.questions.map((q) => [q.id, q]));
        chosenQuestions = explicitIds
          .map((id) => qMap.get(id))
          .filter((q): q is AnsarVdpQuestion => Boolean(q));
      } else {
        const pool = store.questions.filter((q) => {
          if (!includeUnverified && !q.verified) return false;
          if (!targetSubjects.includes(q.subject)) return false;
          if (difficulty !== "mixed" && q.difficulty !== difficulty) return false;
          return true;
        });

        if (pool.length < requestedCount) {
          return res.status(400).json({
            error: `নির্বাচিত শর্তে যাচাইকৃত প্রশ্ন রয়েছে ${pool.length}টি, কিন্তু প্রয়োজন ${requestedCount}টি। অনুগ্রহ করে আরও প্রশ্ন যুক্ত/যাচাই করুন অথবা AI Question Generator ব্যবহার করুন।`,
            availableCount: pool.length,
            requestedCount,
            shortage: requestedCount - pool.length,
          });
        }

        // Balanced subject sampling when randomizeQuestions is true
        const picked: AnsarVdpQuestion[] = [];
        const pickedSet = new Set<string>();
        const buckets = new Map<AnsarVdpSubject, AnsarVdpQuestion[]>();
        for (const subj of targetSubjects) {
          const items = pool.filter((q) => q.subject === subj);
          buckets.set(subj, randomizeQuestions ? shuffleArray(items) : items);
        }

        let round = 0;
        while (picked.length < requestedCount && round < 200) {
          let addedInRound = false;
          const iterSubjects = randomizeQuestions
            ? shuffleArray(targetSubjects)
            : targetSubjects;
          for (const subj of iterSubjects) {
            if (picked.length >= requestedCount) break;
            const list = buckets.get(subj) || [];
            const next = list.shift();
            if (next && !pickedSet.has(next.id)) {
              picked.push(next);
              pickedSet.add(next.id);
              addedInRound = true;
            }
          }
          if (!addedInRound) break;
          round++;
        }
        chosenQuestions = randomizeQuestions ? shuffleArray(picked) : picked;
      }

      if (chosenQuestions.length === 0) {
        return res.status(400).json({ error: "No eligible questions selected" });
      }

      const testId = formatTestCode(store.nextTestSeq);
      store.nextTestSeq += 1;
      const nowIso = new Date().toISOString();
      const customTitle = safeCleanText(req.body?.title || "", 220);
      const test: AnsarVdpModelTest = {
        testId,
        title:
          customTitle ||
          `আনসার ও ভিডিপি উপজেলা প্রশিক্ষক প্রস্তুতি — মডেল টেস্ট ${testId.replace("AVD-", "")}`,
        subtitle:
          safeCleanText(req.body?.subtitle || "", 160) ||
          "Preliminary Model Test",
        description:
          safeCleanText(req.body?.description || "", 500) ||
          "অনলাইনে অনুশীলনমূলক MCQ পরীক্ষায় অংশগ্রহণ করুন।",
        questionCount: chosenQuestions.length,
        durationMinutes,
        difficulty,
        subjects: targetSubjects,
        randomizeQuestions,
        randomizeOptions,
        isEnabled,
        questionIds: chosenQuestions.map((q) => q.id),
        questionSnapshots: chosenQuestions.map((q, idx) =>
          sanitizeQuestionForDisplay(q, idx + 1)
        ),
        createdBy: actorLabel,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      store.tests.unshift(test);
      writeStore(store);

      return res.status(201).json({ success: true, test });
    }
  );

  app.patch(
    "/api/ansar-vdp/admin/tests/:testId",
    rateLimit(10 * 60 * 1000, 60),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const testId = safeCleanText(req.params.testId, 64).toUpperCase();
      const store = readStore();
      const idx = store.tests.findIndex(
        (t) => t.testId.toUpperCase() === testId
      );
      if (idx < 0) {
        return res.status(404).json({ error: "Model test not found" });
      }
      const current = store.tests[idx];
      store.tests[idx] = {
        ...current,
        title:
          req.body?.title !== undefined
            ? safeCleanText(req.body.title, 220) || current.title
            : current.title,
        subtitle:
          req.body?.subtitle !== undefined
            ? safeCleanText(req.body.subtitle, 160)
            : current.subtitle,
        description:
          req.body?.description !== undefined
            ? safeCleanText(req.body.description, 500)
            : current.description,
        durationMinutes:
          req.body?.durationMinutes !== undefined
            ? Math.min(180, Math.max(5, Number(req.body.durationMinutes) || current.durationMinutes))
            : current.durationMinutes,
        isEnabled:
          typeof req.body?.isEnabled === "boolean"
            ? req.body.isEnabled
            : current.isEnabled,
        updatedAt: new Date().toISOString(),
      };
      writeStore(store);
      return res.json({ success: true, test: store.tests[idx] });
    }
  );

  app.delete(
    "/api/ansar-vdp/admin/tests/:testId",
    rateLimit(10 * 60 * 1000, 40),
    requireAuth(examAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const testId = safeCleanText(req.params.testId, 64).toUpperCase();
      const store = readStore();
      const next = store.tests.filter((t) => t.testId.toUpperCase() !== testId);
      if (next.length === store.tests.length) {
        return res.status(404).json({ error: "Model test not found" });
      }
      store.tests = next;
      writeStore(store);
      return res.json({ success: true });
    }
  );

  // =========================================================================
  // PUBLIC CANDIDATE ROUTES (Zero BNCC Login Required; Answer Keys Strictly Strip-Isolated)
  // =========================================================================

  app.get("/api/ansar-vdp/public/tests", rateLimit(5 * 60 * 1000, 120), (_req, res) => {
    const store = readStore();
    const tests = store.tests
      .filter((t) => t.isEnabled)
      .map((t) => sanitizeTestMeta(t));
    return res.json({ tests });
  });

  app.get(
    "/api/ansar-vdp/public/tests/:testId",
    rateLimit(5 * 60 * 1000, 120),
    async (req, res) => {
      const testId = safeCleanText(req.params.testId, 64).toUpperCase();
      const wantPreview = String(req.query?.preview || "") === "1";
      const store = readStore();
      const test = store.tests.find((t) => t.testId.toUpperCase() === testId);
      if (!test) {
        return res.status(404).json({ error: "Model test not found" });
      }

      if (!test.isEnabled) {
        let isAdminPreview = false;
        if (wantPreview) {
          const session = await resolveRequestSession(req);
          if (
            session &&
            examAdminRoles.includes(String(session.role || "").toLowerCase())
          ) {
            isAdminPreview = true;
          }
        }
        if (!isAdminPreview) {
          return res.status(403).json({
            error: "এই মডেল টেস্টটি বর্তমানে বন্ধ রাখা হয়েছে।",
            code: "TEST_DISABLED",
          });
        }
      }

      return res.json({ test: sanitizeTestMeta(test) });
    }
  );

  app.post(
    "/api/ansar-vdp/public/tests/:testId/start",
    rateLimit(10 * 60 * 1000, 80),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const testId = safeCleanText(req.params.testId, 64).toUpperCase();
      const candidateName = safeCleanText(req.body?.candidateName, 140);
      const wantPreview = Boolean(req.body?.preview);
      if (!candidateName || candidateName.length < 2) {
        return res.status(400).json({
          error: "অনুগ্রহ করে পরীক্ষায় অংশগ্রহণের আগে আপনার পূর্ণ নাম লিখুন।",
        });
      }

      const store = readStore();
      const test = store.tests.find((t) => t.testId.toUpperCase() === testId);
      if (!test) {
        return res.status(404).json({ error: "Model test not found" });
      }

      if (!test.isEnabled) {
        let isAdminPreview = false;
        if (wantPreview) {
          const session = await resolveRequestSession(req);
          if (
            session &&
            examAdminRoles.includes(String(session.role || "").toLowerCase())
          ) {
            isAdminPreview = true;
          }
        }
        if (!isAdminPreview) {
          return res.status(403).json({
            error: "এই মডেল টেস্টটি বর্তমানে বন্ধ রাখা হয়েছে।",
            code: "TEST_DISABLED",
          });
        }
      }

      const questionMap = new Map(store.questions.map((q) => [q.id, q]));
      const validIds = test.questionIds.filter((id) => questionMap.has(id));
      if (validIds.length === 0) {
        return res.status(400).json({
          error: "এই মডেল টেস্টের কোনো প্রশ্ন এখনো যুক্ত নেই।",
        });
      }

      const orderedIds = test.randomizeQuestions
        ? shuffleArray(validIds)
        : [...validIds];

      const optionMaps: Record<
        string,
        Record<AnsarVdpOptionKey, AnsarVdpOptionKey>
      > = {};
      if (test.randomizeOptions) {
        for (const qid of orderedIds) {
          const shuffledOrigKeys = shuffleArray([...VALID_OPTION_KEYS]);
          optionMaps[qid] = {
            A: shuffledOrigKeys[0],
            B: shuffledOrigKeys[1],
            C: shuffledOrigKeys[2],
            D: shuffledOrigKeys[3],
          };
        }
      }

      const startedMs = Date.now();
      const expiresMs = startedMs + test.durationMinutes * 60 * 1000;
      const attemptId = `avd_att_${startedMs}_${crypto.randomBytes(5).toString("hex")}`;
      const attemptToken = crypto.randomBytes(24).toString("hex");

      const record: StoredAttemptRecord = {
        attemptId,
        attemptToken,
        testId: test.testId,
        testTitle: test.title,
        candidateName,
        status: "in_progress",
        questionIds: orderedIds,
        optionMaps,
        answers: {},
        startedAt: new Date(startedMs).toISOString(),
        expiresAt: new Date(expiresMs).toISOString(),
      };

      store.attempts.push(record);
      writeStore(store);

      const questions = getAttemptQuestions(record, questionMap);
      return res.status(201).json({
        attemptId: record.attemptId,
        attemptToken: record.attemptToken,
        test: sanitizeTestMeta(test),
        candidateName: record.candidateName,
        status: record.status,
        startedAt: record.startedAt,
        expiresAt: record.expiresAt,
        remainingSeconds: Math.max(0, Math.round((expiresMs - Date.now()) / 1000)),
        questions,
        answers: {},
      });
    }
  );

  app.get(
    "/api/ansar-vdp/public/attempts/:attemptId",
    rateLimit(5 * 60 * 1000, 180),
    (req, res) => {
      const attemptId = safeCleanText(req.params.attemptId, 128);
      const token = String(
        req.headers["x-attempt-token"] || req.query?.token || ""
      ).trim();

      const store = readStore();
      const attempt = store.attempts.find((a) => a.attemptId === attemptId);
      if (!attempt) {
        return res.status(404).json({ error: "Attempt not found" });
      }
      if (!token || token !== attempt.attemptToken) {
        return res.status(403).json({ error: "Invalid attempt token" });
      }

      const test = store.tests.find((t) => t.testId === attempt.testId);
      if (!test) {
        return res.status(404).json({ error: "Model test not found" });
      }

      const questionMap = new Map(store.questions.map((q) => [q.id, q]));
      const expiresMs = new Date(attempt.expiresAt).getTime();

      if (attempt.status === "in_progress" && Date.now() >= expiresMs) {
        finalizeAttempt(attempt, test, questionMap, "auto_submitted");
        writeStore(store);
      }

      const questions = getAttemptQuestions(attempt, questionMap);
      return res.json({
        attemptId: attempt.attemptId,
        attemptToken: attempt.attemptToken,
        test: sanitizeTestMeta(test),
        candidateName: attempt.candidateName,
        status: attempt.status,
        startedAt: attempt.startedAt,
        expiresAt: attempt.expiresAt,
        remainingSeconds:
          attempt.status === "in_progress"
            ? Math.max(0, Math.round((expiresMs - Date.now()) / 1000))
            : 0,
        questions,
        answers: attempt.answers,
        result: attempt.status !== "in_progress" ? attempt.result : undefined,
      });
    }
  );

  app.post(
    "/api/ansar-vdp/public/attempts/:attemptId/answer",
    rateLimit(5 * 60 * 1000, 600),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const attemptId = safeCleanText(req.params.attemptId, 128);
      const token = String(req.headers["x-attempt-token"] || req.body?.attemptToken || "").trim();
      const questionId = safeCleanText(req.body?.questionId, 128);
      const selected = normalizeOptionKey(req.body?.selectedAnswer);

      const store = readStore();
      const attempt = store.attempts.find((a) => a.attemptId === attemptId);
      if (!attempt) {
        return res.status(404).json({ error: "Attempt not found" });
      }
      if (!token || token !== attempt.attemptToken) {
        return res.status(403).json({ error: "Invalid attempt token" });
      }
      if (!questionId || !attempt.questionIds.includes(questionId)) {
        return res.status(400).json({ error: "Invalid questionId for this attempt" });
      }

      const test = store.tests.find((t) => t.testId === attempt.testId);
      if (!test) {
        return res.status(404).json({ error: "Model test not found" });
      }

      const questionMap = new Map(store.questions.map((q) => [q.id, q]));
      if (
        attempt.status === "in_progress" &&
        Date.now() >= new Date(attempt.expiresAt).getTime()
      ) {
        const result = finalizeAttempt(attempt, test, questionMap, "auto_submitted");
        writeStore(store);
        return res.json({
          success: true,
          autoSubmitted: true,
          status: attempt.status,
          result,
        });
      }

      if (attempt.status !== "in_progress") {
        return res.status(409).json({
          error: "পরীক্ষা ইতিমধ্যে জমা দেওয়া হয়েছে।",
          status: attempt.status,
          result: attempt.result,
        });
      }

      if (selected) {
        attempt.answers[questionId] = selected;
      } else {
        delete attempt.answers[questionId];
      }
      writeStore(store);
      return res.json({
        success: true,
        savedCount: Object.keys(attempt.answers).length,
      });
    }
  );

  app.post(
    "/api/ansar-vdp/public/attempts/:attemptId/submit",
    rateLimit(10 * 60 * 1000, 60),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const attemptId = safeCleanText(req.params.attemptId, 128);
      const token = String(
        req.headers["x-attempt-token"] || req.body?.attemptToken || ""
      ).trim();

      const store = readStore();
      const attempt = store.attempts.find((a) => a.attemptId === attemptId);
      if (!attempt) {
        return res.status(404).json({ error: "Attempt not found" });
      }
      if (!token || token !== attempt.attemptToken) {
        return res.status(403).json({ error: "Invalid attempt token" });
      }

      const test = store.tests.find((t) => t.testId === attempt.testId);
      if (!test) {
        return res.status(404).json({ error: "Model test not found" });
      }

      const questionMap = new Map(store.questions.map((q) => [q.id, q]));

      if (attempt.status === "in_progress") {
        // Accept final answer snapshot if sent on submit
        if (req.body?.answers && typeof req.body.answers === "object") {
          for (const [qid, ans] of Object.entries(req.body.answers)) {
            if (!attempt.questionIds.includes(qid)) continue;
            const norm = normalizeOptionKey(ans);
            if (norm) attempt.answers[qid] = norm;
          }
        }
        const mode = req.body?.isAutoSubmit ? "auto_submitted" : "submitted";
        const result = finalizeAttempt(attempt, test, questionMap, mode);
        writeStore(store);
        return res.json({ success: true, result });
      }

      return res.json({ success: true, result: attempt.result });
    }
  );
}
