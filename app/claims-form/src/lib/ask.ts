// One confirm dialog in the page style, in place of the browser's confirm(). Esc means Cancel.
import { $ } from "./dom";

type Dialog = HTMLElement & { open: boolean; headerText: string; initialFocus: string };
type Button = HTMLElement & { design: string };

let answer: ((ok: boolean) => void) | null = null;

function close(ok: boolean): void {
  const done = answer;
  answer = null;
  ($("askDialog") as Dialog).open = false;
  done?.(ok);
}

/** Opens the dialog and resolves true for the OK button, false for Cancel or Esc. Focus starts on Cancel. */
export function ask(opts: { title: string; text: string; ok: string; danger?: boolean }): Promise<boolean> {
  if (answer) close(false); // only one dialog at a time
  const dialog = $("askDialog") as Dialog;
  dialog.headerText = opts.title;
  $("askText").textContent = opts.text;
  const ok = $("askOk") as Button;
  ok.textContent = opts.ok;
  ok.design = opts.danger ? "Negative" : "Emphasized";
  dialog.initialFocus = "askCancel";
  dialog.open = true;
  return new Promise((resolve) => (answer = resolve));
}

export function initAsk(): void {
  $("askOk").addEventListener("click", () => close(true));
  $("askCancel").addEventListener("click", () => close(false));
  // Esc or any other close: Cancel. The buttons call close() first, so answer is null then.
  $("askDialog").addEventListener("close", () => {
    if (answer) close(false);
  });
}
