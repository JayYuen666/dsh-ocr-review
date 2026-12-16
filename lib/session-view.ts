// lib/session-view.ts —— ocr_session 的**展示投影**。
//
// 为什么单独一层：OCR 的 `session list/show/comments --json` 是给人和程序看的完整记录，
// 一个真实会话就能到 27KB / 39KB / 828KB（comments 里 thinking 占绝大部分）。直接把这团
// JSON 塞给模型既会撞宿主 stdout 上限，也会让模型在几十个逐文件 coverage 数组里找关键字段。
// 这里只保留「下一次判断要用的字段」：会话身份、范围、计数、终态、失败归因、逐文件检查点和
// 评论正文；逐文件 coverage 的 selected/completed/excluded 明细只留计数。
//
// 这是纯函数层：不读文件、不跑进程、不依赖 host。host.ts 负责在 stdout 被截断时从 spill
// 文件读回完整文本，再调用这里。

import { classifySeverity } from "./severity.ts";
import { arrayOf, isRecord, asText } from "@jayyuen66/dsh-plugin-shared/tool";

export interface SessionRunFailureView {
  classification: string;
  reason: string;
}

export interface SessionCoverageView {
  selected: number;
  completed: number;
  reused: number;
  failed: number;
  waived: number;
  excluded: number;
}

export interface SessionResumeLineageView {
  type: string;
  schemaVersion: string;
  runId: string;
  parentRunId: string;
  sourceProvider: string;
  sourceModel: string;
  targetProvider: string;
  targetModel: string;
}

export interface SessionScopeView {
  reviewMode: string;
  diffFrom: string;
  diffTo: string;
  diffCommit: string;
  resumedFrom: string;
  resumeLineage: SessionResumeLineageView | null;
}

export interface SessionManifestInputView {
  mode: string;
  requestedFrom: string;
  requestedHead: string;
  resolvedBase: string;
  resolvedHead: string;
  exactRange: string;
  sourceArtifactSha256: string;
  /** `run_manifest.input.workspace_snapshot`（OCR 1.14.13 起标识 workspace 审查固定在启动时快照）。 */
  workspaceSnapshot: boolean;
}

export interface SessionManifestView {
  schemaVersion: string;
  runId: string;
  parentRunId: string;
  operation: string;
  terminalState: string;
  /** `run_manifest.execution.ocr_version`（OCR 1.14.9 起用于标识产出该会话的 CLI 版本；1.14.14 核对未变）。 */
  ocrVersion: string;
  input: SessionManifestInputView;
  elapsedMs: number;
  runFailure: SessionRunFailureView | null;
  coverage: SessionCoverageView;
}

export interface SessionSummaryView {
  sessionId: string;
  filePath: string;
  repoDir: string;
  gitBranch: string;
  model: string;
  reviewMode: string;
  /** 本次会话的审查范围与恢复血缘；list/show 都带出，避免只看得到 review_mode。 */
  scope: SessionScopeView;
  startTime: string;
  endTime: string;
  durationMs: number;
  selectedFiles: number;
  completedFiles: number;
  failedFiles: number;
  reusedFiles: number;
  waivedFiles: number;
  totalComments: number;
  llmFailures: number;
  aborted: boolean;
  legacy: boolean;
  /** OCR 的 analysis 产物目录；本会话没有启用 analysis 时为 null。 */
  analysisDir: string | null;
  manifest: SessionManifestView | null;
}

export interface SessionItemView {
  type: string;
  timestamp: string;
  filePath: string;
  oldPath: string;
  newPath: string;
  comments: number;
  error: string;
}

export interface SessionListView {
  sessions: SessionSummaryView[];
}

export interface SessionShowView {
  summary: SessionSummaryView;
  items: SessionItemView[];
  /** 1.14.14 的 session_end.llm_retry_report；只从会话 JSONL 末行读取，list 不扫文件。 */
  retryReport: SessionRetryReportView | null;
}

export interface SessionRetryReportView {
  schemaVersion: string;
  totalRequests: number;
  retriedRequests: number;
  totalRetries: number;
  recoveredRequests: number;
  failedRequests: number;
  cancelledRequests: number;
}

export interface SessionCommentView {
  path: string;
  content: string;
  /** OCR 原始 severity；归一后的等级另见 level。 */
  severity: string;
  level: "critical" | "high" | "medium" | "low";
  category: string;
  startLine: number;
  endLine: number;
  existingCode: string;
  suggestionCode: string;
  thinking?: string;
}

export interface SessionCommentsView {
  /** 有效评论条数（丢弃无效条目后、截断前；原始条数另见 droppedInvalid）。 */
  total: number;
  comments: SessionCommentView[];
  /** 非对象条目被丢弃的条数。 */
  droppedInvalid: number;
  /** 模型没要求 thinking 时，这里是被省略的条数。 */
  thinkingOmitted: number;
}

export interface SessionProjectionOptions {
  /** comments 是否带出 OCR 的推理文本；默认 false，thinking 通常是最大字段。 */
  includeThinking: boolean;
  /** comments 最多保留多少条；超出部分只留计数。 */
  commentLimit: number;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function bool(value: unknown): boolean {
  return value === true;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

const JSONL_SUFFIX = /\.jsonl$/u;

function analysisDirOf(filePath: string): string | null {
  return filePath === "" ? null : `${filePath.replace(JSONL_SUFFIX, "")}/analysis`;
}

function coverageView(raw: unknown): SessionCoverageView {
  const coverage = record(raw);
  return {
    selected: arrayOf(coverage?.["selected"]).length,
    completed: arrayOf(coverage?.["completed"]).length,
    reused: arrayOf(coverage?.["reused"]).length,
    failed: arrayOf(coverage?.["failed"]).length,
    waived: arrayOf(coverage?.["waived"]).length,
    excluded: arrayOf(coverage?.["excluded"]).length,
  };
}

function runFailureView(raw: unknown): SessionRunFailureView | null {
  const failure = record(raw);
  if (failure === undefined) {
    return null;
  }
  const classification = asText(failure["classification"]);
  const reason = asText(failure["reason"]);
  return classification === "" && reason === "" ? null : { classification, reason };
}

function resumeLineageView(raw: unknown): SessionResumeLineageView | null {
  const lineage = record(raw);
  if (lineage === undefined) {
    return null;
  }
  return {
    type: asText(lineage["type"]),
    schemaVersion: asText(lineage["schema_version"]),
    runId: asText(lineage["run_id"]),
    parentRunId: asText(lineage["parent_run_id"]),
    sourceProvider: asText(lineage["source_provider"]),
    sourceModel: asText(lineage["source_model"]),
    targetProvider: asText(lineage["target_provider"]),
    targetModel: asText(lineage["target_model"]),
  };
}

function scopeView(summary: Record<string, unknown>): SessionScopeView {
  return {
    reviewMode: asText(summary["review_mode"]),
    diffFrom: asText(summary["diff_from"]),
    diffTo: asText(summary["diff_to"]),
    diffCommit: asText(summary["diff_commit"]),
    resumedFrom: asText(summary["resumed_from"]),
    resumeLineage: resumeLineageView(summary["resume_lineage"]),
  };
}

function manifestInputView(raw: unknown): SessionManifestInputView {
  const input = record(raw);
  return {
    mode: asText(input?.["mode"]),
    requestedFrom: asText(input?.["requested_from"]),
    requestedHead: asText(input?.["requested_head"]),
    resolvedBase: asText(input?.["resolved_base"]),
    resolvedHead: asText(input?.["resolved_head"]),
    exactRange: asText(input?.["exact_range"]),
    sourceArtifactSha256: asText(input?.["source_artifact_sha256"]),
    workspaceSnapshot: bool(input?.["workspace_snapshot"]),
  };
}

function manifestView(raw: unknown): SessionManifestView | null {
  const manifest = record(raw);
  if (manifest === undefined) {
    return null;
  }
  const execution = record(manifest["execution"]);
  return {
    schemaVersion: asText(manifest["schema_version"]),
    runId: asText(manifest["run_id"]),
    parentRunId: asText(manifest["parent_run_id"]),
    operation: asText(manifest["operation"]),
    terminalState: asText(manifest["terminal_state"]),
    ocrVersion: execution === undefined ? "" : asText(execution["ocr_version"]),
    input: manifestInputView(manifest["input"]),
    elapsedMs: count(manifest["elapsed_ms"]),
    runFailure: runFailureView(manifest["run_failure"]),
    coverage: coverageView(manifest["coverage"]),
  };
}

function summaryView(raw: unknown): SessionSummaryView | null {
  const summary = record(raw);
  if (summary === undefined) {
    return null;
  }
  const filePath = asText(summary["file_path"]);
  const analysis = record(summary["analysis"]);
  return {
    sessionId: asText(summary["session_id"]),
    filePath,
    repoDir: asText(summary["repo_dir"]),
    gitBranch: asText(summary["git_branch"]),
    model: asText(summary["model"]),
    reviewMode: asText(summary["review_mode"]),
    scope: scopeView(summary),
    startTime: asText(summary["start_time"]),
    endTime: asText(summary["end_time"]),
    durationMs: Math.round(count(summary["duration_ns"]) / 1_000_000),
    selectedFiles: count(summary["selected_files"]),
    completedFiles: count(summary["completed_files"]),
    failedFiles: count(summary["failed_files"]),
    reusedFiles: count(summary["reused_files"]),
    waivedFiles: count(summary["waived_files"]),
    totalComments: count(summary["total_comments"]),
    llmFailures: count(summary["llm_failures"]),
    aborted: bool(summary["aborted"]),
    legacy: bool(summary["legacy"]),
    analysisDir: bool(analysis?.["enabled"]) ? analysisDirOf(filePath) : null,
    manifest: manifestView(summary["run_manifest"]),
  };
}

function itemView(raw: unknown): SessionItemView | null {
  const item = record(raw);
  if (item === undefined) {
    return null;
  }
  return {
    type: asText(item["type"]),
    timestamp: asText(item["timestamp"]),
    filePath: asText(item["file_path"]),
    oldPath: asText(item["old_path"]),
    newPath: asText(item["new_path"]),
    comments: count(item["comments"]),
    error: asText(item["error"]),
  };
}

function commentView(raw: unknown): SessionCommentView | null {
  const comment = record(raw);
  if (comment === undefined) {
    return null;
  }
  const content = asText(comment["content"]);
  const thinking = asText(comment["thinking"]);
  if (content === "" && thinking === "") {
    return null;
  }
  const severity = asText(comment["severity"]);
  return {
    path: asText(comment["path"]) || asText(comment["file_path"]),
    content,
    severity,
    level: classifySeverity(severity).level,
    category: asText(comment["category"]),
    startLine: count(comment["start_line"]),
    endLine: count(comment["end_line"]),
    existingCode: asText(comment["existing_code"]),
    suggestionCode: asText(comment["suggestion_code"]),
    ...(thinking === "" ? {} : { thinking }),
  };
}

function listView(raw: unknown[]): SessionListView {
  const sessions = raw
    .map((entry) => summaryView(entry))
    .filter((entry): entry is SessionSummaryView => entry !== null);
  return { sessions };
}

function showView(raw: Record<string, unknown>): SessionShowView | null {
  const summary = summaryView(raw["summary"]);
  if (summary === null || !Array.isArray(raw["items"])) {
    return null;
  }
  const items = raw["items"]
    .map((entry) => itemView(entry))
    .filter((entry): entry is SessionItemView => entry !== null);
  return { summary, items, retryReport: null };
}

/**
 * 给 show 投影挂上 `session_end.llm_retry_report`。报告住在会话 JSONL 的最后一行，
 * 1.14.14 的 `session show --json` 不返回它；只有显式 show 时才读文件，list 不扫盘。
 * 缺失、末行不是 `session_end` 或没有非空 `schema_version` 时保持 null，
 * 不把「没读到」写成一次零重试。
 */
export function withRetryReport(view: SessionShowView, raw: unknown): SessionShowView {
  const report = record(raw);
  const schemaVersion = report === undefined ? "" : asText(report["schema_version"]).trim();
  if (report === undefined || schemaVersion === "") {
    return { ...view, retryReport: null };
  }
  return {
    ...view,
    retryReport: {
      schemaVersion,
      totalRequests: count(report["total_requests"]),
      retriedRequests: count(report["retried_requests"]),
      totalRetries: count(report["total_retries"]),
      recoveredRequests: count(report["recovered_requests"]),
      failedRequests: count(report["failed_requests"]),
      cancelledRequests: count(report["cancelled_requests"]),
    },
  };
}

function commentsView(raw: unknown[], options: SessionProjectionOptions): SessionCommentsView {
  let droppedInvalid = 0;
  let thinkingOmitted = 0;
  const comments: SessionCommentView[] = [];
  for (const entry of raw) {
    const comment = commentView(entry);
    if (comment === null) {
      droppedInvalid += 1;
    } else {
      const projected = options.includeThinking ? comment : { ...comment };
      if (!options.includeThinking && projected.thinking !== undefined) {
        thinkingOmitted += 1;
        delete projected.thinking;
      }
      comments.push(projected);
    }
  }
  const total = comments.length;
  return {
    total,
    comments: comments.slice(0, options.commentLimit),
    droppedInvalid,
    thinkingOmitted,
  };
}

/** 解析 `ocr_session` 的 JSON；返回值的 kind 跟实际顶层形状一致，不跟请求的 action 硬绑。 */
export type SessionParsed =
  | { kind: "list"; value: SessionListView }
  | { kind: "show"; value: SessionShowView }
  | { kind: "comments"; value: SessionCommentsView };

/**
 * @param text - OCR 的完整 `--json` 输出。
 * @param expected - 请求的 action；用于区分「comments 空数组」与「list 空数组」。
 * @param options - comments 的投影预算。
 * @returns 解析失败（不是 JSON / 形状不认识）时 null，调用方回退到原始文本。
 */
export function parseSessionText(
  text: string,
  expected: "list" | "show" | "comments",
  options: SessionProjectionOptions,
): SessionParsed | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (Array.isArray(parsed)) {
    // show/comments 缺 id 时 OCR 会回退成 list（数组），所以这里按形状优先判断；
    // expected=comments 时空数组本身就是「这个会话没有评论」，与空 list 只差一个 kind。
    if (expected === "comments" && parsed.length === 0) {
      return { kind: "comments", value: commentsView(parsed, options) };
    }
    if (
      expected === "comments" &&
      parsed.length > 0 &&
      record(parsed[0]) !== undefined &&
      (record(parsed[0])?.["content"] !== undefined || record(parsed[0])?.["path"] !== undefined)
    ) {
      return { kind: "comments", value: commentsView(parsed, options) };
    }
    return { kind: "list", value: listView(parsed) };
  }
  if (isRecord(parsed)) {
    const view = showView(parsed);
    return view === null ? null : { kind: "show", value: view };
  }
  return null;
}
