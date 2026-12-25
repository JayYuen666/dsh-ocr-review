import { isRecord } from "@jayyuen66/dsh-plugin-shared/tool";
import { format, type OcrReviewMessages } from "./messages.ts";
import { AUTH_ACCOUNT_MAX_LENGTH, normalizeAuthAccount } from "./remote-shape.ts";

export type PreparedAuthAccount =
  | { readonly ok: true; readonly account: string }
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
