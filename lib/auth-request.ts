import { isRecord } from "@jayyuen66/dsh-plugin-shared/tool";
import { format, type OcrReviewMessages } from "./messages.ts";
import { AUTH_ACCOUNT_MAX_LENGTH, normalizeAuthAccount } from "./remote-shape.ts";

export type PreparedAuthAccount =
  | { readonly ok: true; readonly account: string }
  | { readonly ok: false; readonly error: string };

export type PreparedAuthSelect =
  | { readonly ok: true; readonly clientId: string }
  | { readonly ok: false; readonly error: string };

/** 校验 Remote 入参；undefined 表示省略请求，null 等非对象请求按非法参数拒绝。 */
export function prepareAuthAccount(
  request: unknown,
  messages: OcrReviewMessages,
): PreparedAuthAccount {
  if (request !== undefined && !isRecord(request)) {
    return {
      ok: false,
      error: format(messages.authAccountInvalid, {
        max: String(AUTH_ACCOUNT_MAX_LENGTH),
      }),
    };
  }

  const accountValue = isRecord(request) ? request["account"] : undefined;
  const account = normalizeAuthAccount(accountValue);
  if (account.ok) {
    return { ok: true, account: account.account };
  }

  if (
    account.reason === "controlCharacter" &&
    typeof accountValue === "string" &&
    accountValue.includes("\u0000")
  ) {
    return {
      ok: false,
      error: format(messages.noNulBytes, { name: "account" }),
    };
  }

  return {
    ok: false,
    error: format(messages.authAccountInvalid, {
      max: String(AUTH_ACCOUNT_MAX_LENGTH),
    }),
  };
}

/** 校验 `auth select` 的 client id；空白 ID 不能像 status 一样解释为活动账号。 */
export function prepareAuthSelectRequest(
  request: unknown,
  messages: OcrReviewMessages,
): PreparedAuthSelect {
  if (request === undefined || !isRecord(request)) {
    return {
      ok: false,
      error: format(messages.authSelectInvalid, {
        max: String(AUTH_ACCOUNT_MAX_LENGTH),
      }),
    };
  }

  const clientValue = request["clientId"] ?? request["account"];
  const client = normalizeAuthAccount(clientValue);
  if (!client.ok) {
    if (
      client.reason === "controlCharacter" &&
      typeof clientValue === "string" &&
      clientValue.includes("\u0000")
    ) {
      return {
        ok: false,
        error: format(messages.noNulBytes, { name: "clientId" }),
      };
    }
    return {
      ok: false,
      error: format(messages.authSelectInvalid, {
        max: String(AUTH_ACCOUNT_MAX_LENGTH),
      }),
    };
  }
  if (client.account === "") {
    return { ok: false, error: messages.authSelectClientRequired };
  }
  return { ok: true, clientId: client.account };
}
