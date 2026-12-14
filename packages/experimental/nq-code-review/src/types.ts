/**
 * Wire contracts for the NQ code review capability. A run freezes one review
 * target, turns reviewer output into evidence-checked findings, and publishes
 * a durable report. Results stay flat `{ ok, code?, ... }` records so the
 * generated Typert schemas remain simple.
 * @module @deepseek-ai/dsh-nq-code-review/types
 */

/** One registered workspace the browser may review. */
export interface CodeReviewWorkspace {
  /** Stable workspace record id. */
  readonly id: string
  /** Canonical directory path. */
  readonly path: string
  /** Display title. */
  readonly title: string
}

/** Registered-workspace listing. */
export interface CodeReviewWorkspacesResult {
  /** Workspaces in registry order. */
  readonly workspaces: readonly CodeReviewWorkspace[]
}

/** Which local change set one run reviews. */
export type CodeReviewTargetRequest =
  | { readonly kind: 'working' }
  | { readonly kind: 'commit'; readonly commit: string }
  | { readonly kind: 'range'; readonly from: string; readonly to?: string }

/** Review start request accepted by the Remote and the model tool. */
export interface CodeReviewStartRequest {
  /** Registered workspace directory to review; unknown paths are rejected. */
  readonly workspacePath: string
  /** Local change selection; omission reviews the working tree against HEAD. */
  readonly target?: CodeReviewTargetRequest
  /** Code-host change request URL; mutually exclusive with local target fields. */
  readonly url?: string
  /** Legacy single commit selector retained for older clients. */
  readonly commit?: string
  /** Legacy range base retained for older clients. */
  readonly from?: string
  /** Legacy range end retained for older clients. */
  readonly to?: string
  /** Optional reviewer background context passed to the review backend. */
  readonly background?: string
}

/** Typed start failure codes. */
export type CodeReviewStartFailure =
  | 'unknown-workspace'
  | 'invalid-range'
  | 'invalid-target'
  | 'provider-unavailable'
  | 'busy'

/** Start result: a run id immediately, or a typed rejection. */
export interface CodeReviewStartResult {
  /** Whether a background run was started. */
  readonly ok: boolean
  /** Failure code when no run was started. */
  readonly code?: CodeReviewStartFailure
  /** Run id to poll with the status call. */
  readonly runId?: string
}

/** Lifecycle state of one review run. */
export type CodeReviewRunState = 'running' | 'succeeded' | 'failed' | 'cancelled'

/** Human-readable progress phase while a run is active. */
export type CodeReviewRunPhase = 'resolving-target' | 'reviewing' | 'verifying' | 'reporting'

/** Typed run failure codes. */
export type CodeReviewFailureCode =
  | 'invalid-target'
  | 'git-failure'
  | 'cli-not-found'
  | 'exit-failure'
  | 'bad-output'
  | 'timeout'
  | 'head-changed'
  | 'report-write-failed'

/** Why one run failed, with an actionable message. */
export interface CodeReviewFailure {
  /** Stable machine code. */
  readonly code: CodeReviewFailureCode
  /** Human-readable explanation, including the install command or stderr tail. */
  readonly message: string
}

/** Finding importance. `blocker` replaces the CLI's `critical` label. */
export type ReviewSeverity = 'blocker' | 'high' | 'medium' | 'low'

/** Finding classification. */
export type ReviewCategory =
  | 'correctness'
  | 'security'
  | 'performance'
  | 'maintainability'
  | 'test'
  | 'style'
  | 'documentation'
  | 'other'

/** How strongly the report can stand behind one finding. */
export type ReviewVerification = 'confirmed' | 'plausible' | 'unverified'

/** Overall outcome a reader should act on. */
export type ReviewVerdict = 'block' | 'needs-changes' | 'no-confirmed-issue' | 'insufficient-evidence'

/** One changed path in the frozen target. */
export interface ReviewChangedFile {
  /** Repository-relative path. */
  readonly path: string
  /** Git status letter normalized for display. */
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed' | 'unknown'
  /** Added lines reported by the diff summary. */
  readonly additions: number
  /** Deleted lines reported by the diff summary. */
  readonly deletions: number
}

/** Immutable input one review run examined. */
export interface ReviewTarget {
  /** Where the change set came from. */
  readonly source: 'local' | 'code-host'
  /** Canonical workspace path for local targets, host repository id for code hosts. */
  readonly repository: string
  /** Base commit object name. */
  readonly baseCommit: string
  /** Head commit object name. */
  readonly headCommit: string
  /** Repository-relative changed paths, sorted. */
  readonly changedFiles: readonly string[]
  /** Per-file change statistics used by the planner and the report. */
  readonly files: readonly ReviewChangedFile[]
  /** Unified diff text. */
  readonly diff: string
  /** SHA-256 of `diff`, used to detect a moving working tree. */
  readonly diffSha256: string
  /** Change request web page, when the target came from a code host. */
  readonly url?: string
}

/** One finding that passed evidence validation. */
export interface ReviewFinding {
  /** Stable identity within this report. */
  readonly id: string
  /** Stable identity across reruns of the same target and wording. */
  readonly fingerprint: string
  /** Importance. */
  readonly severity: ReviewSeverity
  /** Classification. */
  readonly category: ReviewCategory
  /** Repository-relative file path. */
  readonly path: string
  /** First affected line (1-based). */
  readonly startLine: number
  /** Last affected line (1-based). */
  readonly endLine: number
  /** One-line title. */
  readonly title: string
  /** What is wrong. */
  readonly problem: string
  /** Concrete consequence if the change ships. */
  readonly impact: string
  /** Verbatim source excerpt the finding refers to. */
  readonly evidence: string
  /** Conditions that make the defect reachable. */
  readonly trigger: string
  /** Suggested fix, when the reviewer supplied one. */
  readonly suggestion?: string
  /** Reviewer confidence, 0 to 1. */
  readonly confidence: number
  /** Evidence strength after source validation. */
  readonly verification: ReviewVerification
  /** Whether the finding came from a reviewer, a check, or the verifier. */
  readonly origin: 'reviewer' | 'check' | 'verifier'
}

/** One configured check command and its result. */
export interface ReviewCheck {
  /** Display name. */
  readonly name: string
  /** Literal argv executed with the workspace as cwd. */
  readonly command: readonly string[]
  /** Process exit code, or null when the process could not start. */
  readonly exitCode: number | null
  /** Normalized outcome. */
  readonly status: 'passed' | 'failed' | 'skipped' | 'error'
  /** Wall-clock duration in milliseconds. */
  readonly durationMs: number
  /** Bounded tail of combined output. */
  readonly outputSummary: string
}

/** One known coverage gap or rejected finding class. */
export interface ReviewGap {
  /** Stable reason code. */
  readonly code:
    | 'evidence-not-found'
    | 'file-missing'
    | 'line-out-of-range'
    | 'duplicate-finding'
    | 'reviewer-failed'
    | 'checks-not-run'
    | 'target-changed'
    | 'truncated'
  /** Human-readable explanation. */
  readonly message: string
  /** Affected path, when the gap is file-scoped. */
  readonly path?: string
}

/** Model and run provenance for the report. */
export interface ReviewProvenance {
  /** Backend label, such as `ocr` or `in-harness`. */
  readonly backend: string
  /** Model reported by the backend, when known. */
  readonly model?: string
  /** Provider reported by the backend, when known. */
  readonly provider?: string
  /** Review start, Unix milliseconds. */
  readonly startedAt: number
  /** Review finish, Unix milliseconds. */
  readonly finishedAt: number
  /** Total wall-clock duration in milliseconds. */
  readonly durationMs: number
  /** Files the reviewer examined. */
  readonly filesReviewed: number
  /** Token accounting, when the backend reports it. */
  readonly totalTokens?: number
}

/** Final structured report. */
export interface ReviewReport {
  /** Report schema version. */
  readonly schemaVersion: 1
  /** Overall outcome. */
  readonly verdict: ReviewVerdict
  /** Frozen target the report examined. */
  readonly target: ReviewTarget
  /** Evidence-checked findings, sorted by severity. */
  readonly findings: readonly ReviewFinding[]
  /** Configured checks and their results. */
  readonly checks: readonly ReviewCheck[]
  /** Coverage gaps and rejected findings. */
  readonly gaps: readonly ReviewGap[]
  /** One-paragraph summary for readers and model tools. */
  readonly summary: string
  /** Backend and timing provenance. */
  readonly provenance: ReviewProvenance
  /** Report generation instant, Unix milliseconds. */
  readonly generatedAt: number
}

/** One run's state and, once finished, its report or failure. */
export interface CodeReviewRunStatus {
  /** Run id minted at start. */
  readonly runId: string
  /** Canonical workspace directory under review. */
  readonly workspacePath: string
  /** Lifecycle state. */
  readonly state: CodeReviewRunState
  /** Current phase while running. */
  readonly phase?: CodeReviewRunPhase
  /** Start instant, Unix milliseconds. */
  readonly startedAt: number
  /** Finish instant, Unix milliseconds, once settled. */
  readonly finishedAt?: number
  /** Final report after a successful run. */
  readonly report?: ReviewReport
  /** Typed failure after a failed run. */
  readonly failure?: CodeReviewFailure
  /** Whether the target moved while the run was in flight. */
  readonly stale?: boolean
}

/** Status request for one run. */
export interface CodeReviewStatusRequest {
  /** Run id returned by start. */
  readonly runId: string
}

/** Status result: the run record, or a typed not-found rejection. */
export interface CodeReviewStatusResult {
  /** Whether the run is retained. */
  readonly ok: boolean
  /** Failure code when the run is unknown or evicted. */
  readonly code?: 'not-found'
  /** The run record. */
  readonly run?: CodeReviewRunStatus
}

/** Cancel request for one run. */
export interface CodeReviewCancelRequest {
  /** Run id returned by start. */
  readonly runId: string
}

/** Cancel result. */
export interface CodeReviewCancelResult {
  /** Whether a running run was asked to stop; false for unknown or settled runs. */
  readonly cancelled: boolean
}

/** One retained run reduced to a list row. */
export interface CodeReviewRunSummary {
  /** Run id minted at start. */
  readonly runId: string
  /** Canonical workspace directory under review. */
  readonly workspacePath: string
  /** Workspace display title at list time. */
  readonly workspaceTitle: string
  /** Lifecycle state. */
  readonly state: CodeReviewRunState
  /** Start instant, Unix milliseconds. */
  readonly startedAt: number
  /** Finish instant, Unix milliseconds, once settled. */
  readonly finishedAt?: number
  /** Verdict after a successful run. */
  readonly verdict?: ReviewVerdict
  /** Retained finding count after a successful run. */
  readonly findingCount?: number
  /** Whether the target moved while the run was in flight. */
  readonly stale?: boolean
}

/** Recent-run listing, newest first. */
export interface CodeReviewRunsResult {
  /** Retained runs, bounded by the retention limit. */
  readonly runs: readonly CodeReviewRunSummary[]
}

/** Export format for a finished report. */
export type CodeReviewReportFormat = 'markdown' | 'json'

/** Report export request. */
export interface CodeReviewReportRequest {
  /** Run id returned by start. */
  readonly runId: string
  /** Requested serialization. */
  readonly format: CodeReviewReportFormat
}

/** Report export result. */
export interface CodeReviewReportResult {
  /** Whether the report exists in the requested format. */
  readonly ok: boolean
  /** Failure code when the run or report is unavailable. */
  readonly code?: 'not-found' | 'not-ready' | 'io-error'
  /** Serialized report text. */
  readonly content?: string
  /** Suggested file name. */
  readonly fileName?: string
}
