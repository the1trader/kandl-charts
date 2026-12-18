import { Check, Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { AuthApiError, authClient } from "../auth/authClient.ts";
import {
  validateAccessRequestForm,
  type AccessRequestFormErrors,
} from "../auth/validation.ts";

/**
 * Club access request form (landing, #request-access). Kandl accounts are
 * invite-only; this sends name/email (+ optional telegram/note) to the hub
 * for Thomas to review. No promised timeline, no fake success: hub errors
 * and unreachable-hub states are shown plainly.
 */

type FormState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "success"; message: string }
  | { kind: "error"; message: string };

const inputClass = (invalid: boolean) =>
  `w-full rounded-lg border bg-white px-3.5 py-2.5 text-[15px] text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:ring-4 ${
    invalid
      ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
      : "border-slate-300 focus:border-[#089981] focus:ring-[#089981]/15"
  }`;

function retryHint(retryAfterSec: number): string {
  if (retryAfterSec < 60) {
    const secs = Math.max(1, Math.ceil(retryAfterSec));
    return `Please wait about ${secs} second${secs === 1 ? "" : "s"} and try again.`;
  }
  const mins = Math.ceil(retryAfterSec / 60);
  return `Please wait about ${mins} minute${mins === 1 ? "" : "s"} and try again.`;
}

export function RequestAccessForm() {
  const formId = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [telegram, setTelegram] = useState("");
  const [note, setNote] = useState("");
  // Honeypot: hidden from people, filled by naive bots, dropped by the hub.
  const [website, setWebsite] = useState("");
  const [fieldErrors, setFieldErrors] = useState<AccessRequestFormErrors>({});
  const [state, setState] = useState<FormState>({ kind: "idle" });

  const submitting = state.kind === "submitting";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const errors = validateAccessRequestForm({ name, email, telegram, note });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setState({ kind: "submitting" });
    try {
      const res = await authClient.requestAccess({
        name: name.trim(),
        email: email.trim(),
        telegram: telegram.trim() || undefined,
        note: note.trim() || undefined,
        website,
      });
      setState({
        kind: "success",
        message:
          res.message ||
          "Request received. Thomas reviews requests personally — if approved, your invite will arrive by email.",
      });
    } catch (err) {
      if (err instanceof AuthApiError && err.hubUnavailable) {
        setState({
          kind: "error",
          message:
            "Couldn't reach Kandl right now, so your request wasn't sent. Please try again in a bit.",
        });
      } else if (err instanceof AuthApiError && err.status === 429) {
        setState({
          kind: "error",
          message: err.retryAfterSec
            ? `${err.message} ${retryHint(err.retryAfterSec)}`
            : err.message,
        });
      } else {
        setState({
          kind: "error",
          message:
            err instanceof Error ? err.message : "Something went wrong. Please try again.",
        });
      }
    }
  };

  if (state.kind === "success") {
    return (
      <div
        role="status"
        className="mx-auto max-w-xl rounded-2xl border border-[#089981]/30 bg-[#089981]/5 px-6 py-8 text-center"
      >
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#089981] text-white">
          <Check className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="mt-4 text-base font-semibold text-slate-900">Request sent</p>
        <p className="mx-auto mt-2 max-w-md text-[15px] leading-relaxed text-slate-600">
          {state.message}
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-[#fbfcfa] p-6 text-left sm:p-8"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`${formId}-name`}
            className="mb-1.5 block text-sm font-medium text-slate-700"
          >
            Name
          </label>
          <input
            id={`${formId}-name`}
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? `${formId}-name-error` : undefined}
            className={inputClass(Boolean(fieldErrors.name))}
          />
          {fieldErrors.name && (
            <p id={`${formId}-name-error`} className="mt-1 text-[13px] text-red-600">
              {fieldErrors.name}
            </p>
          )}
        </div>
        <div>
          <label
            htmlFor={`${formId}-email`}
            className="mb-1.5 block text-sm font-medium text-slate-700"
          >
            Email
          </label>
          <input
            id={`${formId}-email`}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? `${formId}-email-error` : undefined}
            className={inputClass(Boolean(fieldErrors.email))}
          />
          {fieldErrors.email && (
            <p id={`${formId}-email-error`} className="mt-1 text-[13px] text-red-600">
              {fieldErrors.email}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4">
        <label
          htmlFor={`${formId}-telegram`}
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          Telegram <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <input
          id={`${formId}-telegram`}
          type="text"
          autoComplete="off"
          value={telegram}
          onChange={(e) => setTelegram(e.target.value)}
          placeholder="@yourhandle"
          className={inputClass(false)}
        />
      </div>

      <div className="mt-4">
        <label
          htmlFor={`${formId}-note`}
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          Note <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <textarea
          id={`${formId}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Anything Thomas should know — how you trade, who sent you, …"
          rows={4}
          className={`${inputClass(false)} resize-y`}
        />
      </div>

      {/* Honeypot: not for people. */}
      <div aria-hidden="true" className="hidden">
        <input
          type="text"
          name="website"
          autoComplete="off"
          tabIndex={-1}
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      {state.kind === "error" && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          {state.message}
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#089981] px-6 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#067a68] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#089981]/40 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {submitting ? "Sending…" : "Request access"}
      </button>
      <p className="mt-3 text-center text-[13px] leading-relaxed text-slate-500">
        Watching the chart stays free for everyone. This is only for a club account.
      </p>
    </form>
  );
}
