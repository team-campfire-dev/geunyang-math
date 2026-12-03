import { z } from 'zod';
import type { AssignmentPolicy, AssignmentSchedule } from '@/shared/api';

export type { AssignmentPolicy, AssignmentSchedule } from '@/shared/api';

export const assignmentPolicySchema = z.object({
  kind: z.enum(['homework', 'exam', 'review', 'practice']),
  hints: z.boolean(),
  results: z.enum(['per-item', 'after-submission']),
  solutions: z.enum(['never', 'after-submission']),
}).strict();

const moment = z.object({ kind: z.literal('at'), at: z.string().datetime() }).strict();
const afterCompletion = z.object({ kind: z.literal('after'), days: z.number().int().positive() }).strict();
export const assignmentScheduleSchema = z.object({ opens: moment.optional(), due: z.union([moment, afterCompletion]).optional() }).strict();

/**
 * The review a lesson issues for itself: hints allowed, each answer graded as it is saved, and the
 * worked solution readable once the review has been handed in — which is what `after-submission`
 * has always meant and what nothing used to honour.
 */
export const reviewPolicy: AssignmentPolicy = { kind: 'review', hints: true, results: 'per-item', solutions: 'after-submission' };
/**
 * A problem set the learner picked for themselves, to solve without the lesson around it.
 *
 * It is taken exactly like a review — hints allowed, each answer graded as it is saved — and is a
 * separate value only because nobody assigned it. A screen that says「배정된 과제」would be lying
 * about work somebody chose, and a recommended moment means nothing for work started just now.
 */
export const practicePolicy: AssignmentPolicy = { kind: 'practice', hints: true, results: 'per-item', solutions: 'after-submission' };

export function parseAssignmentPolicy(value: unknown): AssignmentPolicy {
  return assignmentPolicySchema.parse(value);
}
/**
 * Whether a grade is still held back: the work shows results only once it is handed in, and it has
 * not been. Everything that could reveal a grade asks this one question, so an exam cannot leak
 * its verdict through a count, a help page or a set of questions built from the mistakes.
 */
export const resultsHeld = (policy: AssignmentPolicy, submissionStatus: string) =>
  policy.results === 'after-submission' && submissionStatus !== 'submitted';
/** The same question for an attempt read with its sitting. An answer given outside any sitting is never held. */
export const attemptHeld = (attempt: { submission: { status: string; recipient: { assignment: { policy: unknown } } } | null }) =>
  !!attempt.submission && resultsHeld(parseAssignmentPolicy(attempt.submission.recipient.assignment.policy), attempt.submission.status);

export function parseAssignmentSchedule(value: unknown): AssignmentSchedule {
  return assignmentScheduleSchema.parse(value);
}

type Window = { opensAt: Date | null; dueAt: Date | null };

/**
 * The assignment keeps the rule and the recipient keeps the moment. A relative due date is
 * resolved once, when the work is issued, from when this person finished what it follows; an
 * absolute one stays on the assignment and the recipient's own column stays empty.
 */
export function recipientDates(schedule: AssignmentSchedule, completedAt: Date | null): Window {
  const due = schedule.due?.kind === 'after' && completedAt ? new Date(completedAt.getTime() + schedule.due.days * 86_400_000) : null;
  return { opensAt: null, dueAt: due };
}

/** What this recipient sees: their own moment when one was set, otherwise the assignment's rule. */
export function assignmentWindow(schedule: AssignmentSchedule, recipient: Window): Window {
  return {
    opensAt: recipient.opensAt ?? (schedule.opens ? new Date(schedule.opens.at) : null),
    dueAt: recipient.dueAt ?? (schedule.due?.kind === 'at' ? new Date(schedule.due.at) : null),
  };
}
