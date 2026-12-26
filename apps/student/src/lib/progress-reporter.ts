// Ergonomic usage reporting over the generated SDK. The app reports facts;
// the server decides completion — completed() resolves with the server's
// answer or with what went wrong, and none of the three ever throws.
import { Progress, type ReportProgressData } from "@headless-lms/sdk";

import { statusOf } from "./api/shared";

export type ProgressTargetRef = { activity: string };

export type ProgressStatusValue = "in-progress" | "completed";

export type CompletionAnswer = ProgressStatusValue | "refused" | "failed";

/** One reported fact: `asset` names the subject within the target (absent =
 *  the target itself), `completed` is the learner's claim; every other field
 *  is the asset type's own vocabulary, passed through opaquely. */
export interface ProgressReportItem {
  asset?: string;
  completed?: boolean;
  [key: string]: unknown;
}

export interface ProgressReporter {
  /** The student is on the target — creates the record on first touch. */
  opened(): void;
  /** Send a batch of report items; resolves with the target's status. */
  report(items: ProgressReportItem[]): Promise<ProgressStatusValue | null>;
  /** The learner claims done; resolves with the server's decision, `refused` when
   *  the lesson is closed to them, or `failed` when no answer came. */
  completed(): Promise<CompletionAnswer>;
}

export function progressReporter(target: ProgressTargetRef): ProgressReporter {
  const post = async (items: ProgressReportItem[]): Promise<ProgressStatusValue> => {
    const result = await Progress.reportProgress({
      activity: target.activity,
      reports: items as NonNullable<ReportProgressData["body"]>["reports"],
    });
    return result.status;
  };
  const send = async (items: ProgressReportItem[]): Promise<ProgressStatusValue | null> => {
    try {
      return await post(items);
    } catch {
      return null;
    }
  };
  return {
    opened() {
      void send([]);
    },
    report(items: ProgressReportItem[]) {
      return send(items);
    },
    async completed() {
      try {
        return await post([{ completed: true }]);
      } catch (error) {
        const status = statusOf(error);
        return status === 403 || status === 404 ? "refused" : "failed";
      }
    },
  };
}
