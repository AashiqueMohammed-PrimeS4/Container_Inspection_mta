// The only place the page talks to the service.
import { $ } from "../lib/dom";

/** OData error body: { error: { message, code, target, details[] } }. */
export type ApiErrorDetail = { message: string; code?: string; target?: string };
export type ApiError = ApiErrorDetail & { details?: ApiErrorDetail[]; status?: number };

/** Called before the error is thrown when the service answers SESSION_EXPIRED. */
let sessionExpired: () => void = () => {};
export const onSessionExpired = (fn: () => void): void => {
  sessionExpired = fn;
};

/** Browsers cap keepalive bodies at 64 KB. */
const KEEPALIVE_MAX = 60 * 1024;

/** POST to an unbound action on /public. keepalive: the request survives a tab that goes to the background or closes. */
export async function call<T = unknown>(action: string, body: unknown, options: { keepalive?: boolean } = {}): Promise<T> {
  const text = JSON.stringify(body);
  const res = await fetch(`/public/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: text,
    keepalive: options.keepalive === true && text.length < KEEPALIVE_MAX,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = {
      ...(data.error ?? { message: `Request failed (${res.status})` }),
      status: res.status,
    } as ApiError;
    if (error.code === "SESSION_EXPIRED") sessionExpired();
    throw error;
  }
  return data as T;
}

/** Fills a ui5-select with one ui5-option per row of a code list (code, name). show "code" for narrow fields. */
export async function fillSelect(id: string, path: string, show: "name" | "code" = "name"): Promise<void> {
  const res = await fetch(path, {
    headers: { Accept: "application/json" },
  });
  const { value = [] } = (await res.json().catch(() => ({}))) as {
    value?: { code: string; name: string }[];
  };
  for (const row of value) {
    const opt = document.createElement("ui5-option") as HTMLElement & {
      value: string;
    };
    opt.value = row.code;
    opt.textContent = show === "code" ? row.code : row.name;
    $(id).appendChild(opt);
  }
}
