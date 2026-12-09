import type { TestTotals } from "../engine/types";
import type { FailingTest, ReportFormat } from "./parse";

/** Shapes shared with the browser (TestsCard) and the demo. */

export interface SuiteResult {
  suite: string;
  sha: string;
  tests: number | null;
  failed: number | null;
  skipped: number | null;
  lineCoverage: number | null;
  branchCoverage: number | null;
  durationMs: number | null;
  runUrl: string | null;
  receivedAt: string;
  formats: ReportFormat[];
  failing: FailingTest[];
}

export interface ChangeTests {
  suites: SuiteResult[];
  totals: TestTotals | null;
  /** Commits the change is made of (where results were looked for). */
  commits: number;
}
