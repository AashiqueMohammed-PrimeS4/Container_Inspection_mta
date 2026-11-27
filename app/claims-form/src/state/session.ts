// The verified email and its form token, kept for this tab only (sessionStorage).
const KEY = "claims.session";
const PENDING = "claims.pending";
const DONE = "claims.done";

export type Session = { email: string; token: string; drafts?: boolean };

function load(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

let current = load();

export const session = (): Session | null => current;

/** Drafts on for this session (from verifyCode). A session without the flag counts as off. */
export const draftsOn = (): boolean => current?.drafts === true;

export function setSession(s: Session | null): void {
  current = s;
  try {
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
    else {
      sessionStorage.removeItem(KEY);
      sessionStorage.removeItem(PENDING);
    }
  } catch {
    // private mode: the session lives in memory only
  }
}

/** A renewed token from a save or an upload. */
export const setToken = (token: string | null | undefined): void => {
  if (current && token) setSession({ ...current, token });
};

/** Every draft call sends these two. */
export const auth = () => ({ email: current?.email ?? "", formToken: current?.token ?? "" });

/** The unsaved form data after a failed save, until the next good save. */
export function keepPending(draftId: string | null, data: unknown): void {
  try {
    sessionStorage.setItem(PENDING, JSON.stringify({ draftId, data }));
  } catch {
    // memory only
  }
}

export function takePending(draftId: string | null): unknown {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING) ?? "null");
    return p && p.draftId === draftId ? p.data : null;
  } catch {
    return null;
  }
}

/** The claim just submitted, shown once in a dialog after the page reloads to the draft list. */
export type Done = { caseId: string; files: number };

export function keepDone(done: Done): void {
  try {
    sessionStorage.setItem(DONE, JSON.stringify(done));
  } catch {
    // no dialog after the reload; the mail has the claim number
  }
}

export function takeDone(): Done | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(DONE) ?? "null") as Done | null;
    sessionStorage.removeItem(DONE);
    return d?.caseId ? d : null;
  } catch {
    return null;
  }
}

export const clearPending = (): void => {
  try {
    sessionStorage.removeItem(PENDING);
  } catch {
    // none
  }
};
