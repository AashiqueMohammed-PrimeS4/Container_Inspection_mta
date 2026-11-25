// Entry point: gate, drafts list, form with autosave, receipt. The steps never import each other.
import "./ui5";
import { call, onSessionExpired, type ApiError } from "./api/client";
import { $, busy, show, type Field } from "./lib/dom";
import { clearOnEdit, clearStates, focusFirstError, note, showCallError, showFieldErrors } from "./lib/errors";
import type { ClaimReceipt, VerifyResult } from "./models/claim";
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
import { auth, clearPending, session, setSession, setToken, takePending } from "./state/session";
import { loadStored, pending, shownFiles, syncAll, syncSlot } from "./steps/draft-files";
import { initDrafts, renderDrafts } from "./steps/drafts";
import { initGate } from "./steps/gate";
import { checkRequired, initForm, readClaim, readDraftData, writeClaim } from "./steps/form";
import { initLookup } from "./steps/lookup";
import { initPhotos, readFiles, renderSlot } from "./steps/photos";
import { initPreview, openPreview } from "./steps/preview";
import { initReceipt, showReceipt, uploadAll } from "./steps/receipt";

// Recorded once when the page loads. The service checks it against the bot filter.
const formOpenedAt = new Date().toISOString();
const lists = initForm();
/** True while a draft is written into the form: those change events are not edits. */
let loading = false;
let lastSection = "";

initPhotos({ onPreview: openPreview, onChanged: syncSlot });
initPreview({
  onRemoved: (slot) => {
    renderSlot(slot);
    syncSlot(slot);
  },
});
initReceipt();
clearOnEdit($("step-claim"));

// The title goes to capm only when the customer typed one. Else capm keeps the automatic title current.
let titleTyped = false;
$("draftTitle").addEventListener("input", () => {
  titleTyped = true;
});
initDraft({ read: readDraftData, title: () => (titleTyped ? ($("draftTitle").value ?? "") : ""), onState: showSaveState });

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

initGate((email, token) => {
  setSession({ email, token });
  void showDrafts();
});
initDrafts({
  open: (id) => void openDraftById(id),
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
  void showDrafts();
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
  $("emailEcho").value = session()!.email;
  loading = true;
  try {
    const data = (takePending(d?.draftId ?? null) as DraftData | null) ?? (d ? (JSON.parse(d.data) as DraftData) : (prefill ?? {}));
    await writeClaim(data, lists);
    $("draftTitle").value = d?.ownTitle ?? "";
    ($("draftTitle") as Field & { placeholder: string }).placeholder = d?.title || "Draft title";
    titleTyped = !!d?.ownTitle;
    if (d) await loadStored(d.draftId, d.files);
  } catch (e) {
    showCallError(e, "msg2");
  } finally {
    loading = false;
  }
  openDraft(d);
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
  } catch (e) {
    showCallError(e, "msg0");
  }
}

async function restore(id: string): Promise<void> {
  try {
    const r = await call<DraftSaved>("restoreDraft", { ...auth(), draftId: id });
    setToken(r.token);
    await showDrafts();
  } catch (e) {
    showCallError(e, "msg0");
  }
}

async function removeDraft(id: string, fromForm: boolean): Promise<void> {
  if (!confirm("Delete this draft and its files? This cannot be undone.")) return;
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
  if (!(await flush()) && !confirm("Your last changes are not saved. Leave anyway?")) return;
  closeDraft();
  then();
}

$("btnDraft").addEventListener("click", () => void flush());
$("btnMyDrafts").addEventListener("click", () => void leave(() => location.reload()));
$("btnBack").addEventListener("click", () => void leave(signOut));
$("btnSignOut").addEventListener("click", signOut);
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
    syncAll(); // files that waited or failed while the session was gone
  } catch (e) {
    showCallError(e, "msg2");
  }
});

// Submit: checks, the last save, then submitDraft. No upload loop: the files are in S/4 already.
$("btnSubmit").addEventListener("click", async () => {
  clearStates();
  const s = session();
  if (!s) return; // the form is only reachable through the gate
  const claim = readClaim(readFiles(), formOpenedAt, s.token);
  const missing = checkRequired(claim);
  if (missing.length) {
    showFieldErrors(missing);
    focusFirstError();
    return;
  }
  if (pending()) return note("msgFiles", "Wait until all files are saved, or use Retry uploads.");
  let receipt: ClaimReceipt;
  busy(true);
  try {
    if (!(await flush())) return; // a panel (conflict or new code) is showing
    const { draftId, version } = current();
    receipt = await call<ClaimReceipt>("submitDraft", {
      ...auth(),
      draftId,
      version,
      accuracyDeclared: claim.accuracyDeclared,
      privacyConsented: claim.privacyConsented,
      files: shownFiles(),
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
  showReceipt(receipt);
  show("step-claim", false);
  show("step-done", true);
  window.scrollTo(0, 0);
  await uploadAll({ caseId: receipt.caseId, email: s.email, formToken: s.token }, []); // no files left: the final receipt at once
});

function showSaveState(state: SaveState, info?: DraftSaved | ApiError): void {
  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const saved = info as DraftSaved | undefined;
  const text: Record<SaveState, string> = {
    saving: "Saving...",
    saved: saved?.savedAt ? `Saved ${time(saved.savedAt)}` : "Saved",
    retrying: "Not saved, retrying",
    conflict: "Not saved",
    reverify: "Not saved",
    closed: "Not saved",
    limit: "Not saved",
    invalid: "Not saved",
  };
  $("saveState").textContent = text[state];
  if (saved?.expiresOn) $("draftExpiry").textContent = `Kept until ${new Date(saved.expiresOn).toLocaleDateString()}`;
  show("conflict", state === "conflict");
  show("reverify", state === "reverify");
  if (state === "closed" || state === "limit" || state === "invalid") showCallError(info, "msg2");
}
