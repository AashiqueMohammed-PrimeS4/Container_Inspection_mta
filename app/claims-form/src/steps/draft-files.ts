// Draft files: one queue for uploads and removals, and the stored files of a draft that opens again.
import { call, type ApiError } from "../api/client";
import { toBase64 } from "../lib/compress";
import { $, show } from "../lib/dom";
import { note } from "../lib/errors";
import { DOCUMENT_SLOTS, PHOTO_SLOTS, type FileSlot } from "../models/claim";
import type { DraftFile } from "../models/draft";
import { ensureDraft } from "../state/draft";
import * as files from "../state/files";
import { auth, setToken } from "../state/session";
import { addStored } from "./photos";

/** Waits before the extra tries of one call. Only for a lost connection or a 5xx answer. */
const RETRY_WAITS_MS = [2000, 5000];

/** File on screen -> its row in S/4. */
const stored = new Map<files.PickedFile, { slot: FileSlot; seq: number }>();
/** Rows in S/4 whose file left the screen. */
const orphans: { slot: FileSlot; seq: number }[] = [];
const failed = new Set<files.PickedFile>();
/** Files exist, but no draft could be created yet (saving is paused). */
let waiting = false;
let queue: Promise<void> = Promise.resolve();
let running = 0;
/** Uploads of the current run: shown as "Saving files: 3 of 8" until the queue is empty. */
let toSave = 0;
let saved = 0;

/** The upload count, under the photos and next to the Save draft button. */
function progress(): void {
  const text = toSave ? `Saving files: ${saved} of ${toSave}` : "";
  for (const id of ["fileProgress", "fileProgressBottom"]) {
    $(id).textContent = text;
    show(id, Boolean(text));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const transient = (e: unknown) => e instanceof TypeError || ((e as ApiError)?.status ?? 0) >= 500;
const onScreen = (slot: FileSlot, f: files.PickedFile) => files.list(slot).includes(f);
const SLOTS: FileSlot[] = [...PHOTO_SLOTS, ...DOCUMENT_SLOTS];

/** Something is not in S/4 yet: an upload or removal is queued, failed or waiting. Submit must wait. */
export const pending = (): boolean => running > 0 || failed.size > 0 || orphans.length > 0 || waiting;

/** Files wait for a draft that could not be created yet (a field was not valid, or the session expired). */
export const filesWaiting = (): boolean => waiting;

/** The stored rows of the files on screen, for submitDraft. S/4 moves only these to the claim. */
export const shownFiles = () => [...stored.entries()].filter(([f, row]) => onScreen(row.slot, f)).map(([, row]) => row);

/** Strictly one call at a time: file numbers never collide and the count checks in capm hold. */
function enqueue(job: () => Promise<void>): void {
  running++;
  queue = queue
    .then(job)
    .catch(() => undefined)
    .finally(() => {
      running--;
      if (!running) {
        toSave = saved = 0; // run done (or failed: the failure message says what is left)
        progress();
      }
    });
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!transient(e) || attempt >= RETRY_WAITS_MS.length) throw e;
      await sleep(RETRY_WAITS_MS[attempt]);
    }
  }
}

/** Called after every change of a slot. */
export function syncSlot(slot: FileSlot): void {
  enqueue(async () => {
    for (const f of [...failed]) if (!SLOTS.some((s) => onScreen(s, f))) failed.delete(f); // removed after a failed upload
    const hasRows = [...stored.values()].some((row) => row.slot === slot);
    if (!files.list(slot).length && !hasRows && !orphans.length) return; // nothing to store, no empty draft
    const draftId = await ensureDraft();
    if (!draftId) {
      waiting = true; // the next good save (main.ts) or the Verify button of the new code calls syncAll()
      show("btnRetryUploads", true);
      return;
    }
    waiting = false;
    for (const [f, row] of [...stored])
      if (row.slot === slot && !onScreen(slot, f)) {
        stored.delete(f);
        orphans.push(row);
      }
    await removeOrphans(draftId);
    const todo = files.list(slot).filter((f) => !stored.has(f));
    toSave += todo.length;
    progress();
    for (const f of todo) {
      if (stored.has(f)) continue;
      await upload(draftId, slot, f);
      saved++;
      progress();
    }
  });
}

/** Every slot again: after a new code, or Retry uploads. */
export function syncAll(): void {
  failed.clear();
  for (const slot of SLOTS) syncSlot(slot);
}

async function removeOrphans(draftId: string): Promise<void> {
  while (orphans.length) {
    const row = orphans[0];
    try {
      await withRetry(() => call("removeDraftFile", { ...auth(), draftId, ...row }));
    } catch (e) {
      if ((e as ApiError)?.status !== 404) {
        note("msgFiles", "A removed file could not be deleted yet. Use Retry uploads.");
        show("btnRetryUploads", true);
        return;
      }
    }
    orphans.shift();
  }
}

async function upload(draftId: string, slot: FileSlot, f: files.PickedFile): Promise<void> {
  try {
    const r = await withRetry(async () =>
      call<{ seq: number; token: string }>("uploadDraftFile", {
        ...auth(),
        draftId,
        slot,
        fileName: f.name,
        mimeType: f.type,
        content: await toBase64(f.blob),
      }),
    );
    setToken(r.token);
    stored.set(f, { slot, seq: r.seq });
    failed.delete(f);
    if (!onScreen(slot, f)) {
      // removed while the upload ran
      stored.delete(f);
      orphans.push({ slot, seq: r.seq });
      await removeOrphans(draftId);
    }
  } catch (e) {
    failed.add(f);
    note("msgFiles", `${f.name} could not be saved: ${(e as ApiError)?.message ?? "no connection"}. Use Retry uploads.`);
    show("btnRetryUploads", true);
  }
}

/** base64 -> Blob without a data: URL fetch. */
function toBlob(base64: string, type: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** A draft opens again: fetch each stored file and put it back into its tile, one after the other. */
export async function loadStored(draftId: string, list: DraftFile[]): Promise<void> {
  for (const d of list) {
    const r = await call<{ fileName: string; mimeType: string; content: string }>("readDraftFile", {
      ...auth(),
      draftId,
      slot: d.slot,
      seq: d.seq,
    });
    const f = addStored(d.slot, { name: r.fileName, type: r.mimeType, blob: toBlob(r.content, r.mimeType) });
    stored.set(f, { slot: d.slot, seq: d.seq });
  }
}
