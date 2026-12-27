import { errorText } from "@jayyuen66/dsh-plugin-shared/tool";
import {
  buildAuthSelectCommand,
  buildAuthStatusCommand,
  buildOcrHelpCommand,
  CHATGPT_LOGIN_COMMAND,
  describeValue,
} from "./cli.ts";
import { prepareAuthAccount, prepareAuthSelectRequest } from "./auth-request.ts";
import { applyChatGptModel } from "./mcp-config.ts";
import { resolveOcrCapabilities } from "./capabilities.ts";
import { stripAnsi } from "./output.ts";
import { format, type OcrReviewMessages } from "./messages.ts";
import { OCR_REFUSE_STATUS } from "./remote-shape.ts";
import type { OcrAuthReply, OcrAuthSelectReply, OcrChatGptReply } from "./remote-shape.ts";

export interface CliCommandResult {
  readonly exitCode: number | null;
  readonly output: string;
}

export type CliCommandExecutor = (command: string) => Promise<CliCommandResult>;

export interface AuthStatusEndpointDeps {
  readonly messages: OcrReviewMessages;
  readonly version: string | null;
  readonly execute: CliCommandExecutor;
}

async function readAuthStatusHelp(execute: CliCommandExecutor): Promise<string | null> {
  try {
    const { exitCode, output } = await execute(buildOcrHelpCommand("authStatus"));
    if (exitCode !== 0) {
      return null;
    }
    const help = stripAnsi(output);
    return help.trim() === "" ? null : help;
  } catch {
    return null;
  }
}

export async function runAuthStatusEndpoint(
  request: unknown,
  deps: AuthStatusEndpointDeps,
): Promise<OcrAuthReply> {
  const { messages, version, execute } = deps;
  const prepared = prepareAuthAccount(request, messages);
  if (!prepared.ok) {
    return {
      ok: false,
      error: prepared.error,
      status: OCR_REFUSE_STATUS.invalid,
    };
  }
  try {
    if (prepared.account !== "") {
      const help = await readAuthStatusHelp(execute);
      const capabilities = resolveOcrCapabilities({ version, authStatusHelp: help });
      if (capabilities.authStatusAccount === false) {
        return {
          ok: false,
          error: messages.authAccountUnsupported,
          status: OCR_REFUSE_STATUS.invalid,
        };
      }
    }
    const { exitCode, output } = await execute(buildAuthStatusCommand(prepared.account, messages));
    return { ok: exitCode === 0, output, loginCommand: CHATGPT_LOGIN_COMMAND };
  } catch (error) {
    return {
      ok: false,
      error: errorText(error),
      status: OCR_REFUSE_STATUS.invalid,
    };
  }
}

export async function runAuthSelectEndpoint(
  request: unknown,
  messages: OcrReviewMessages,
  execute: CliCommandExecutor,
): Promise<OcrAuthSelectReply> {
  const prepared = prepareAuthSelectRequest(request, messages);
  if (!prepared.ok) {
    return {
      ok: false,
      error: prepared.error,
      status: OCR_REFUSE_STATUS.invalid,
    };
  }
  try {
    const { exitCode, output } = await execute(buildAuthSelectCommand(prepared.clientId, messages));
    if (exitCode !== 0) {
      return {
        ok: false,
        error: output.trim() || messages.authSelectFailed,
        status: OCR_REFUSE_STATUS.invalid,
      };
    }
    return { ok: true, clientId: prepared.clientId, output };
  } catch (error) {
    return {
      ok: false,
      error: errorText(error),
      status: OCR_REFUSE_STATUS.invalid,
    };
  }
}

export async function runChatGptEndpoint(
  model: unknown,
  configPath: string,
  messages: OcrReviewMessages,
): Promise<OcrChatGptReply> {
  if (typeof model !== "string") {
    return {
      ok: false,
      error: format(messages.mustBeString, {
        name: "model",
        received: describeValue(model),
      }),
      status: OCR_REFUSE_STATUS.invalid,
    };
  }
  const result = await applyChatGptModel(configPath, model, messages);
  return result.ok
    ? { ok: true, model: model.trim() }
    : {
        ok: false,
        error: result.error,
        status: OCR_REFUSE_STATUS.invalid,
      };
}
