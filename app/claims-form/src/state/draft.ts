// The open draft: autosave, version and the pause states (conflict, new code needed).
import { call, type ApiError } from "../api/client";
import { AUTOSAVE_MS, type DraftData, type DraftDetail, type DraftSaved } from "../models/draft";
import { auth, clearPending, keepPending, setToken } from "./session";

export type SaveState = "saving" | "saved" | "retrying" | "conflict" | "reverify" | "closed" | "limit" | "invalid";

type Options = {
  read: () => DraftData;
  title: () => string;
  onState: (state: SaveState, info?: DraftSaved | ApiError) => void;
};

/** Wait before the next try when the service could not be reached. */
const RETRY_MS = 10_000;

let opts: Options;
let draftId: string | null = null;
let version: number | null = null;
let dirty = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let inflight: Promise<void> | null = null;
let paused: SaveState | null = null;
let active = false;

export function initDraft(o: Options): void {
  opts = o;
}

/** Starts autosave for a loaded draft, or for a new one (null). */
export function openDraft(d: DraftDetail | null): void {
  draftId = d?.draftId ?? null;
  version = d?.version ?? null;
  dirty = false;
  paused = null;
  active = true;
}

/** Stops autosave (after submit, delete, or when the customer leaves the form). */
export function closeDraft(): void {
  active = false;
  clearTimeout(timer);
}

export const current = () => ({ draftId, version });
export const hasUnsaved = () => active && (dirty || inflight !== null);

/** Any edit. Saves 3 s after the last one. */
export function changed(): void {
  if (!active) return;
  dirty = true;
  if (paused) return;
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), AUTOSAVE_MS);
}

/** Saves now if something changed. true when everything is saved. keepalive: for the save when the tab is hidden. */
export async function flush(keepalive = false): Promise<boolean> {
  clearTimeout(timer);
  while (inflight) await inflight; // one save at a time, else two saves send the same version
  if (!active || paused) return !dirty;
  if (!dirty) return true;
  inflight = save(keepalive);
  await inflight;
  inflight = null;
  return !dirty && !paused;
}

async function save(keepalive: boolean): Promise<void> {
  const data = opts.read();
  dirty = false;
  opts.onState("saving");
  try {
    const body = { ...auth(), draftId, version, title: opts.title(), data: JSON.stringify(data) };
    const r = await call<DraftSaved>("saveDraft", body, { keepalive });
    draftId = r.draftId;
    version = r.version;
    setToken(r.token);
    clearPending();
    opts.onState("saved", r);
  } catch (e) {
    const err = e as ApiError;
    dirty = true;
    keepPending(draftId, data);
    if (err.code === "SESSION_EXPIRED") return pause("reverify", err);
    if (err.status === 409) return pause("conflict", err);
    if (err.status === 410 || err.status === 404) return pause("closed", err);
    if (err.status === 429) return pause("limit", err);
    if (err.status === 400) return pause("invalid", err); // a field is too long: the field shows it, the next edit saves again
    opts.onState("retrying", err);
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), RETRY_MS);
  }
}

function pause(state: SaveState, err: ApiError): void {
  paused = state === "invalid" ? null : state;
  opts.onState(state, err);
}

/** Any call answered SESSION_EXPIRED while the form is open. */
export function pauseForCode(): void {
  if (!active) return;
  clearTimeout(timer);
  paused = "reverify";
  opts.onState("reverify");
}

/** After a new code: continue saving. */
export function resume(): void {
  paused = null;
  if (dirty) changed();
}

/** "Keep mine": take the version of the other window, then save this form over it. Files are separate rows and stay. */
export async function keepMine(): Promise<void> {
  const d = await call<DraftDetail>("readDraft", { ...auth(), draftId });
  version = d.version;
  paused = null;
  dirty = true;
  await flush();
}

/** The first file of a new form creates the draft. null while saving is paused. */
export async function ensureDraft(): Promise<string | null> {
  if (!draftId && active) {
    dirty = true;
    await flush();
  }
  return draftId;
}
