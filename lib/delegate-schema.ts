// SPDX-License-Identifier: Apache-2.0
import type { OcrReviewMessages } from "./messages.ts";

const SCOPE_ENUM = ["workspace", "commit", "branch"] as const;

export function delegatePreviewParameters(messages: OcrReviewMessages): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      repo: { type: "string", description: messages.paramRepo },
      scope: {
        type: "string",
        enum: [...SCOPE_ENUM],
        description: messages.paramScope,
      },
      commit: { type: "string", description: messages.paramCommitShort },
      from: { type: "string", description: messages.paramFromShort },
      to: { type: "string", description: messages.paramToShort },
      background: { type: "string", description: messages.paramBackgroundPreview },
      backgroundFile: { type: "string", description: messages.paramBackgroundFile },
      exclude: {
        type: "array",
        items: { type: "string" },
        description: messages.paramExcludeShort,
      },
      rule: { type: "string", description: messages.paramRule },
      maxGitProcs: { type: "integer", description: messages.paramMaxGitProcs },
    },
  };
}

export function delegateRuleParameters(messages: OcrReviewMessages): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      repo: { type: "string", description: messages.paramRepo },
      paths: {
        type: "array",
        items: { type: "string" },
        description: messages.paramPaths,
      },
      scope: {
        type: "string",
        enum: [...SCOPE_ENUM],
        description: messages.paramScope,
      },
      commit: { type: "string", description: messages.paramCommit },
      from: { type: "string", description: messages.paramFrom },
      to: { type: "string", description: messages.paramTo },
      background: { type: "string", description: messages.paramBackground },
      backgroundFile: { type: "string", description: messages.paramBackgroundFile },
      exclude: {
        type: "array",
        items: { type: "string" },
        description: messages.paramExclude,
      },
      maxGitProcs: {
        type: "integer",
        minimum: 0,
        description: messages.paramMaxGitProcs,
      },
      rule: { type: "string", description: messages.paramRule },
    },
    required: ["paths"],
  };
}
