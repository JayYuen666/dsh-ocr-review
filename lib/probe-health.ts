// SPDX-License-Identifier: Apache-2.0
import { EXPECTED_OCR_CLI_VERSION, type OcrBinaryStatus } from "./cli.ts";
import { format, type OcrReviewMessages } from "./messages.ts";
import type { OcrHealth } from "./remote-shape.ts";

export interface OcrProbeHealthInput {
  readonly status: OcrBinaryStatus;
  readonly probe: {
    readonly ok: boolean;
    readonly version: string | null;
    readonly reason: string;
    readonly output: string;
  };
  readonly consistent: boolean | null;
  readonly installText: string;
  readonly messages: OcrReviewMessages;
}

/** 把版本探测结果收敛成与上游 ocr_health 对齐的四字段健康面。 */
export function ocrProbeHealth(input: OcrProbeHealthInput): OcrHealth {
  const { status, probe, consistent, installText, messages } = input;
  let healthStatus: OcrHealth["status"] = "error";
  if (status.source === "none") {
    healthStatus = "unavailable";
  } else if (probe.ok && probe.version !== null) {
    healthStatus = "ok";
  }

  let detail = format(messages.healthAvailable, { version: probe.version ?? "" });
  if (healthStatus === "unavailable") {
    detail = installText;
  } else if (consistent === false) {
    detail = format(messages.versionMismatch, {
      actual: probe.version ?? "",
      expected: EXPECTED_OCR_CLI_VERSION,
    });
  } else if (healthStatus === "error") {
    detail = [probe.reason, probe.output].filter(Boolean).join(messages.detailSeparator);
  }

  return {
    status: healthStatus,
    executable: status.path ?? "",
    version: probe.version ?? "",
    detail,
  };
}
