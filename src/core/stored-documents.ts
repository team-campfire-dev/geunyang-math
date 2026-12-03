import 'server-only';
import { z } from 'zod';
import type { LessonMetadata, StoredLesson, StoredProblem, StoredProblemSet } from './content';
import type { DiagnosticAnswer, ProblemSetRef, Recommendation, TargetedPracticeRecommendation } from '@/shared/api';

/**
 * Reading the JSON columns back. Each reader checks the shape the code goes on to rely on and
 * nothing more: a draft is stored while it is still being written, so an empty title or a set with
 * no questions yet reads back fine here, and `validateLesson` is what refuses them at publication.
 *
 * Objects are loose so a field this code does not know survives a read and a write back. A document
 * that does not have the shape at all throws, where it used to turn into undefined somewhere later.
 */
const block = z.looseObject({
  blockId: z.string(), kind: z.string(), typeVersion: z.number(), required: z.boolean(),
  payload: z.record(z.string(), z.unknown()), fallback: z.string().optional(),
});
const problemSetRef = z.looseObject({ problemSetId: z.string(), problemSetVersionId: z.string(), problemVersionIds: z.array(z.string()) });
const option = z.looseObject({ id: z.string(), text: z.string() });

const problem = z.looseObject({
  problemVersionId: z.string(),
  conceptKeys: z.array(z.string()),
  promptContent: z.array(block),
  responseSpec: z.looseObject({
    kind: z.enum(['integer', 'rational', 'expression', 'choice']),
    requiredForm: z.string().optional(),
    options: z.array(option).optional(),
  }),
  hintAvailable: z.boolean(),
  gradingSpec: z.discriminatedUnion('kind', [
    z.looseObject({ kind: z.literal('integer'), value: z.number() }),
    z.looseObject({ kind: z.literal('expression'), expression: z.string() }),
    z.looseObject({ kind: z.literal('rational'), numerator: z.number(), denominator: z.number(), requiredForm: z.literal('reduced_fraction').optional() }),
    z.looseObject({ kind: z.literal('choice'), options: z.array(option), correct: z.string() }),
  ]),
  hints: z.array(block),
  solution: z.array(block),
  misreadings: z.array(z.looseObject({ answer: z.string(), misconception: z.string() })).optional(),
}) satisfies z.ZodType<StoredProblem>;

const lessonPublic = z.looseObject({
  lessonKey: z.string(), versionId: z.string(), title: z.string(), summary: z.string(),
  estimatedMinutes: z.number(), conceptKeys: z.array(z.string()), prerequisiteConceptKeys: z.array(z.string()),
  sectionCount: z.number(),
}) satisfies z.ZodType<LessonMetadata>;

const lesson = z.looseObject({
  public: lessonPublic,
  sections: z.array(z.looseObject({
    sectionId: z.string(),
    role: z.enum(['explanation', 'worked_example', 'practice', 'check', 'summary']),
    title: z.string(),
    contentBlocks: z.array(block),
  })),
  review: problemSetRef.nullable(),
}) satisfies z.ZodType<StoredLesson>;

const problemSet = z.looseObject({
  problemSetId: z.string(), courseKey: z.string(), name: z.string().nullable(), versionId: z.string(),
  problems: z.array(problem),
}) satisfies z.ZodType<StoredProblemSet>;

const diagnosticDraft = z.looseObject({
  versionId: z.string(), diagnosticKey: z.string(), title: z.string(), description: z.string(), estimatedMinutes: z.number(),
  problemSetId: z.string(), problemVersionIds: z.array(z.string()), problems: z.array(problem),
});
/** A diagnostic draft as it is stored: the definition it will publish, and the questions with it. */
export type DiagnosticDraftDocument = z.infer<typeof diagnosticDraft>;

const diagnosticAnswer = z.looseObject({
  problemVersionId: z.string(), answer: z.string().nullable(), status: z.enum(['correct', 'incorrect', 'skipped']),
}) satisfies z.ZodType<DiagnosticAnswer>;

const recommendation = z.looseObject({
  lessonKey: z.string(), reason: z.string(), kind: z.enum(['start', 'continue', 'revisit']), suggestedMinutes: z.number(),
}) satisfies z.ZodType<Recommendation>;
const targetedPractice = z.looseObject({
  misconception: z.string(), label: z.string(), reason: z.string(),
  problemCount: z.number(), evidenceIds: z.array(z.string()), recipientId: z.string().nullable(),
}) satisfies z.ZodType<TargetedPracticeRecommendation>;
// A snapshot from before targeted practice was offered has no plan, or a plan without it.
const recommendationSnapshot = z.looseObject({
  recommendations: z.array(recommendation),
  plan: z.looseObject({ targetedPractice: targetedPractice.nullable().optional() }).optional(),
});

export const lessonDocumentOf = (json: unknown): StoredLesson => lesson.parse(json);
export const problemSetDocumentOf = (json: unknown): StoredProblemSet => problemSet.parse(json);
export const diagnosticDraftOf = (json: unknown): DiagnosticDraftDocument => diagnosticDraft.parse(json);
/** The questions a placement run froze when it started. */
export const problemBankOf = (json: unknown): StoredProblem[] => z.array(problem).parse(json);
export const diagnosticAnswersOf = (json: unknown): DiagnosticAnswer[] => z.array(diagnosticAnswer).parse(json);
/** What a published lesson version says about itself, kept beside the document so a list need not load it. */
export const lessonMetadataOf = (json: unknown): { public: LessonMetadata; review: ProblemSetRef | null } =>
  z.looseObject({ public: lessonPublic, review: problemSetRef.nullable().default(null) }).parse(json);
/** The payload of an activity block: the problem set version it names and the questions it picked. */
export const activityRefOf = (payload: unknown): ProblemSetRef => problemSetRef.parse(payload);
export function recommendationSnapshotOf(json: unknown): { recommendations: Recommendation[]; targetedPractice: TargetedPracticeRecommendation | null } {
  const snapshot = recommendationSnapshot.parse(json);
  return { recommendations: snapshot.recommendations, targetedPractice: snapshot.plan?.targetedPractice ?? null };
}
