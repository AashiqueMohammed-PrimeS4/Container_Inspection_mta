// Entry point: gate, drafts list, form with autosave, receipt. The steps never import each other.
import "./ui5";
import { call, onSessionExpired, type ApiError } from "./api/client";
import { ask, initAsk } from "./lib/ask";
import { $, busy, show, toast } from "./lib/dom";
import { clearOnEdit, clearStates, focusFirstError, note, showCallError, showFieldErrors } from "./lib/errors";
import type { ClaimInput, ClaimReceipt, UploadItem, VerifyResult } from "./models/claim";
import { COPY_FIELDS, STALE_DAYS, type DraftData, type DraftDetail, type DraftSaved, type DraftSummary } from "./models/draft";
import {
  changed,
  closeDraft,
  current,
  flush,
  hasUnsaved,
  initDraft,
  keepMine,
  openDraft,
  pauseForCode,
  resume,
  type SaveState,
} from "./state/draft";
import { auth, clearPending, draftsOn, keepDone, session, setSession, setToken, takeDone, takePending } from "./state/session";
import { initSummary, openDone, openSummary } from "./steps/summary";
import { filesWaiting, loadStored, pending, shownFiles, syncAll, syncSlot } from "./steps/draft-files";
import { initDrafts, renderDrafts } from "./steps/drafts";
import { initGate } from "./steps/gate";
import { checkRequired, initForm, readClaim, readDraftData, writeClaim } from "./steps/form";
import { initLookup, updateLookupButton } from "./steps/lookup";
import { initPhotos, readFiles, readUploads, renderSlot } from "./steps/photos";
import { initPreview, openPreview } from "./steps/preview";
import { initReceipt, showReceipt, uploadAll, type UploadContext } from "./steps/receipt";

// Recorded once when the page loads. The service checks it against the bot filter.
const formOpenedAt = new Date().toISOString();
const lists = initForm();
/** True while a draft is written into the form: those change events are not edits. */
let loading = false;
let lastSection = "";

// Drafts off: the files stay in the page until submit, as before drafts.
initPhotos({
  onPreview: openPreview,
  onChanged: (slot) => {
    if (draftsOn()) syncSlot(slot);
  },
});
initPreview({
  onRemoved: (slot) => {
    renderSlot(slot);
    if (draftsOn()) syncSlot(slot);
  },
});
initReceipt();
initAsk();
initSummary(
  () => void submitNow(),
  () => {
    clearPending();
    void startForm(null);
  },
);
clearOnEdit($("step-claim"));

// No title field in the form: capm makes the title from the delivery or sales order and the container.
// A name given with Rename on the list is kept: each save sends it again, else capm would replace it.
let ownTitle = "";
initDraft({ read: readDraftData, title: () => ownTitle, onState: showSaveState });

// Any call answered SESSION_EXPIRED: the new-code panel while the form is open, else back to the gate.
onSessionExpired(() => {
  if (!$("step-claim").hidden) pauseForCode();
  else signOut();
});

const edited = () => {
  if (!loading) changed();
};
$("step-claim").addEventListener("input", edited);
$("step-claim").addEventListener("change", edited);
// Leaving a section saves at once.
$("step-claim").addEventListener("focusin", (e) => {
  const s = (e.target as HTMLElement).closest("section[id^='s']")?.id ?? "";
  if (s && s !== lastSection) {
    lastSection = s;
    void flush();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void flush(true);
});
window.addEventListener("beforeunload", (e) => {
  if (hasUnsaved() || pending()) e.preventDefault();
});

// Look up sends the verified email and its token. Its values are edits, so the draft saves them.
initLookup(() => {
  const s = session();
  return s ? { email: s.email, formToken: s.token } : null;
}, edited);

initGate((email, token, drafts) => {
  setSession({ email, token, drafts });
  void enter();
});
initDrafts({
  open: (id) => void openDraftById(id),
  rename: (d) => void renameDraft(d),
  copy: (id) => void copyDraft(id),
  remove: (id) => void removeDraft(id, false),
  restore: (id) => void restore(id),
  startNew: () => {
    clearPending();
    void startForm(null);
  },
});

// Same tab after a reload: no new code needed.
const saved = session();
if (saved) {
  $("email").value = saved.email;
  const done = takeDone();
  // The dialog does not wait for the list: a slow or failed list never hides the claim number.
  if (done) openDone(done.caseId, done.files);
  void enter();
}

/** After the gate: the drafts list when drafts are on, else the empty form. */
function enter(): Promise<void> {
  $("whoEmail").textContent = session()?.email ?? "";
  show("who", true);
  return draftsOn() ? showDrafts() : startForm(null);
}

async function showDrafts(): Promise<void> {
  let list: DraftSummary[];
  try {
    list = (await call<{ value: DraftSummary[] }>("listDrafts", auth())).value;
  } catch (e) {
    if ((e as ApiError).code === "SESSION_EXPIRED") return signOut();
    return showCallError(e, "msg1");
  }
  if (!list.length) return startForm(null); // no drafts: the form opens empty
  renderDrafts(list);
  show("step-email", false);
  show("step-drafts", true);
}

/** Opens the form for a loaded draft, or empty (null), or prefilled for a copy. */
async function startForm(d: DraftDetail | null, prefill?: DraftData): Promise<void> {
  show("step-email", false);
  show("step-drafts", false);
  show("step-claim", true);
  for (const id of ["draftBar", "btnDraft", "btnDeleteDraft"]) show(id, draftsOn());
  $("draftExpiry").textContent = "";
  lastSavedAt = "";
  ownTitle = d?.ownTitle ?? "";
  setStatus(draftsOn() && !d ? "Not saved yet" : "");
  $("emailEcho").value = session()!.email;
  loading = true;
  try {
    const data = (takePending(d?.draftId ?? null) as DraftData | null) ?? (d ? (JSON.parse(d.data) as DraftData) : (prefill ?? {}));
    await writeClaim(data, lists);
    if (d) await loadStored(d.draftId, d.files);
  } catch (e) {
    showCallError(e, "msg2");
  } finally {
    loading = false;
    updateLookupButton(); // values from the draft or a copy are set without input events
  }
  if (draftsOn()) openDraft(d); // drafts off: no autosave, flush() has nothing to do
  if (prefill) changed(); // a copy is saved at once as a new draft
  if (d) showSaveState("saved", { ...d, token: null });
  const age = d ? Math.floor((Date.now() - Date.parse(d.createdAt)) / 86_400_000) : 0;
  if (age >= STALE_DAYS) note("msg2", `This draft was started ${age} days ago. Check the contact and shipment details.`);
  $("companyName").focus();
}

async function openDraftById(id: string): Promise<void> {
  try {
    await startForm(await call<DraftDetail>("readDraft", { ...auth(), draftId: id }));
  } catch (e) {
    showCallError(e, "msg0");
  }
}

async function copyDraft(id: string): Promise<void> {
  clearPending(); // unsaved data of another draft must not fill the copy
  try {
    const d = await call<DraftDetail>("readDraft", { ...auth(), draftId: id });
    const data = JSON.parse(d.data) as DraftData;
    const kept = Object.fromEntries(COPY_FIELDS.filter((f) => data[f] !== undefined).map((f) => [f, data[f]]));
    await startForm(null, kept as DraftData);
    toast("Details copied");
    note("msg2", "Contact and shipment details are copied. Photos, files, the carrier number and the seal are not copied. Add them for this claim.");
  } catch (e) {
    showCallError(e, "msg0");
  }
}

type Dialog = HTMLElement & { open: boolean };
let renaming: DraftSummary | null = null;
/** The automatic name shown in the list, or "" when the customer gave a name. Saved unchanged, it stays automatic. */
let autoTitle = "";

/** Rename on the list: opens the dialog with the shown name, all text selected. */
async function renameDraft(d: DraftSummary): Promise<void> {
  try {
    const detail = await call<DraftDetail>("readDraft", { ...auth(), draftId: d.draftId });
    renaming = detail;
    autoTitle = detail.ownTitle ? "" : (d.title ?? "");
    $("renameInput").value = detail.ownTitle || autoTitle;
    ($("renameDialog") as Dialog).open = true;
  } catch (e) {
    showCallError(e, "msg0");
  }
}

/** Saves the draft again with the same data and the new name. Empty name: capm makes the automatic one. */
async function saveRename(): Promise<void> {
  const d = renaming as DraftDetail | null;
  if (!d) return;
  $("renameSave").disabled = true;
  try {
    const typed = ($("renameInput").value ?? "").trim().slice(0, 60);
    const title = autoTitle && typed === autoTitle ? "" : typed; // unchanged automatic name: capm keeps it automatic
    const r = await call<DraftSaved>("saveDraft", { ...auth(), draftId: d.draftId, version: d.version, title, data: d.data });
    setToken(r.token);
    ($("renameDialog") as Dialog).open = false;
    renaming = null;
    await showDrafts();
    toast("Draft renamed");
  } catch (e) {
    ($("renameDialog") as Dialog).open = false;
    renaming = null;
    showCallError(e, "msg0");
  } finally {
    $("renameSave").disabled = false;
  }
}
$("renameSave").addEventListener("click", () => void saveRename());
// After the dialog opened: focus the box and select the name, so typing replaces it.
$("renameDialog").addEventListener("open", () => {
  $("renameInput").focus();
  (($("renameInput") as HTMLElement).shadowRoot?.querySelector("input") as HTMLInputElement | null)?.select();
});
$("renameInput").addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key === "Enter") void saveRename();
});
$("renameCancel").addEventListener("click", () => {
  ($("renameDialog") as Dialog).open = false;
  renaming = null;
});

async function restore(id: string): Promise<void> {
  try {
    const r = await call<DraftSaved>("restoreDraft", { ...auth(), draftId: id });
    setToken(r.token);
    await showDrafts();
    toast("Draft restored");
  } catch (e) {
    showCallError(e, "msg0");
  }
}

async function removeDraft(id: string, fromForm: boolean): Promise<void> {
  const text = "Delete this draft and its files? This cannot be undone.";
  if (!(await ask({ title: "Delete draft", text, ok: "Delete", danger: true }))) return;
  try {
    await call("deleteDraft", { ...auth(), draftId: id });
  } catch (e) {
    return showCallError(e, fromForm ? "msg2" : "msg0");
  }
  closeDraft();
  clearPending();
  location.reload(); // back to the list with a clean form
}

function signOut(): void {
  closeDraft();
  setSession(null);
  location.reload();
}

/** Leaves the form: save first. If the save fails, ask, then leave without the "Leave site?" prompt. */
async function leave(then: () => void): Promise<void> {
  if (!(await flush()) && !(await ask({ title: "Changes not saved", text: "Your last changes are not saved. Leave anyway?", ok: "Leave" }))) return;
  closeDraft();
  then();
}

// Save draft: saves now. With nothing to save, it says so instead of doing nothing.
$("btnDraft").addEventListener("click", async () => {
  if (!current().draftId && !hasUnsaved()) return setStatus("Nothing to save yet. Fill in a field first.");
  const wasSaved = !hasUnsaved();
  if (!(await flush())) return; // the save state and any panel say why
  if (wasSaved) setStatus(lastSavedAt ? `All changes saved ${clock(lastSavedAt)}` : "All changes saved");
  toast(lastSavedAt ? `Draft saved at ${clock(lastSavedAt)}` : "Draft saved");
});
$("btnMyDrafts").addEventListener("click", () => void leave(() => location.reload()));
// Sign out in the header: from the form, save first.
$("btnSignOut").addEventListener("click", () => ($("step-claim").hidden ? signOut() : void leave(signOut)));
$("btnDeleteDraft").addEventListener("click", () => {
  const { draftId } = current();
  if (draftId) void removeDraft(draftId, true);
  else void leave(() => location.reload()); // nothing stored yet
});
$("btnRetryUploads").addEventListener("click", () => {
  show("btnRetryUploads", false);
  syncAll();
});
$("btnReload").addEventListener("click", () => {
  closeDraft(); // no "Leave site?" prompt
  clearPending();
  location.reload();
});
$("btnKeepMine").addEventListener("click", async () => {
  show("conflict", false);
  try {
    await keepMine();
  } catch (e) {
    showCallError(e, "msg2");
  }
});
$("btnReSend").addEventListener("click", () => {
  call("requestCode", { email: session()!.email })
    .then(() => note("msg2", "We sent a new code to your email."))
    .catch((e) => showCallError(e, "msg2"));
});
$("btnReVerify").addEventListener("click", async () => {
  try {
    const { token } = await call<VerifyResult>("verifyCode", { email: session()!.email, code: ($("reCode").value ?? "").trim() });
    setToken(token);
    $("reCode").value = "";
    show("reverify", false);
    show("msg2", false);
    resume();
    if (draftsOn()) syncAll(); // files that waited or failed while the session was gone
  } catch (e) {
    showCallError(e, "msg2");
  }
});

/** The checks of Submit. Returns the claim, or null when a field is missing (the errors show on the form). */
function checkedClaim(): ClaimInput | null {
  clearStates();
  const s = session();
  if (!s) return null; // the form is only reachable through the gate
  const claim = readClaim(readFiles(), formOpenedAt, s.token);
  const missing = checkRequired(claim);
  if (!missing.length) return claim;
  showFieldErrors(missing);
  focusFirstError();
  return null;
}

// Submit: checks, the last save, then the summary dialog. Its "Submit claim" calls submitNow().
$("btnSubmit").addEventListener("click", async () => {
  if (!checkedClaim()) return;
  if (draftsOn()) {
    if (pending()) return note("msgFiles", "Wait until all files are saved, or use Retry uploads.");
    busy(true, "Saving your draft…");
    let saved = false;
    try {
      saved = await flush();
    } finally {
      busy(false);
    }
    if (!saved) return; // a panel (conflict or new code) is showing
  }
  openSummary();
});

/** After the summary: submitDraft. No upload loop: the files are in S/4 already. */
async function submitNow(): Promise<void> {
  const claim = checkedClaim();
  const s = session();
  if (!claim || !s) return;
  if (!draftsOn()) return submitOnce(claim, { caseId: "", email: s.email, formToken: s.token });
  if (pending()) return note("msgFiles", "Wait until all files are saved, or use Retry uploads.");
  let receipt: ClaimReceipt;
  let moved = 0;
  busy(true, "Submitting your claim…");
  try {
    if (!(await flush())) return; // a panel (conflict or new code) is showing
    const { draftId, version } = current();
    const draftFiles = shownFiles();
    moved = draftFiles.length;
    receipt = await call<ClaimReceipt>("submitDraft", {
      ...auth(),
      draftId,
      version,
      accuracyDeclared: claim.accuracyDeclared,
      privacyConsented: claim.privacyConsented,
      files: draftFiles,
      formOpenedAt,
      website: claim.website,
    });
  } catch (e) {
    if ((e as ApiError).status === 409) showSaveState("conflict", e as ApiError);
    showCallError(e, "msg2");
    return;
  } finally {
    busy(false);
  }
  closeDraft();
  // S/4 moved the draft files to the claim. A clean page with the draft list, then the claim number in a dialog.
  keepDone({ caseId: receipt.caseId, files: moved });
  location.reload();
}

/** Drafts off: submitClaim, then each file is uploaded to the claim, as before drafts. */
async function submitOnce(claim: ClaimInput, ctx: UploadContext): Promise<void> {
  let receipt: ClaimReceipt;
  busy(true, "Submitting your claim…");
  try {
    receipt = await call<ClaimReceipt>("submitClaim", { claim });
  } catch (e) {
    showCallError(e, "msg2");
    return;
  } finally {
    busy(false);
  }
  await finish(receipt, { ...ctx, caseId: receipt.caseId }, readUploads());
}

/** The receipt page, then the uploads that are left. stored: files already on the claim. */
async function finish(receipt: ClaimReceipt, ctx: UploadContext, uploads: UploadItem[], stored = 0): Promise<void> {
  showReceipt(receipt);
  show("step-claim", false);
  show("step-done", true);
  window.scrollTo(0, 0);
  await uploadAll(ctx, uploads, stored);
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
let lastSavedAt = "";

/** The save status, in the draft bar and next to the Save draft button. */
function setStatus(text: string): void {
  $("saveState").textContent = text;
  $("saveStateBottom").textContent = text;
}

function showSaveState(state: SaveState, info?: DraftSaved | ApiError): void {
  const saved = info as DraftSaved | undefined;
  if (state === "saved") {
    lastSavedAt = saved?.savedAt ?? "";
    if (filesWaiting()) {
      show("btnRetryUploads", false); // the files that waited for the draft are stored now
      syncAll();
    }
  }
  const text: Record<SaveState, string> = {
    saving: "Saving...",
    saved: saved?.savedAt ? `Saved ${clock(saved.savedAt)}` : "Saved",
    retrying: "Not saved, retrying",
    conflict: "Not saved",
    reverify: "Not saved",
    closed: "Not saved",
    limit: "Not saved",
    invalid: "Not saved",
  };
  setStatus(text[state]);
  if (saved?.expiresOn) $("draftExpiry").textContent = `Expires on ${new Date(saved.expiresOn).toLocaleDateString()}`;
  show("conflict", state === "conflict");
  show("reverify", state === "reverify");
  if (state === "closed" || state === "limit" || state === "invalid") showCallError(info, "msg2");
}
