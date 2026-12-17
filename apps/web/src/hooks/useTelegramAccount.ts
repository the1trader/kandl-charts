import { useEffect, useSyncExternalStore } from "react";
import {
  kandlAlertsApi,
  type TelegramLinkChallengeItem,
  type TelegramUserStatus,
} from "../adapter/kandl-hub.ts";
import { toast } from "../services/toast.ts";

export interface TelegramAccountState {
  status: TelegramUserStatus | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  challenge: TelegramLinkChallengeItem | null;
}

const POLL_INTERVAL_MS = 2_500;

let state: TelegramAccountState = {
  status: null,
  loading: false,
  busy: false,
  error: null,
  challenge: null,
};

let initialized = false;
let inflight: Promise<TelegramUserStatus | null> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let waitingForChallengeCode: string | null = null;
let listenersBound = false;

const subscribers = new Set<() => void>();

function emit(): void {
  for (const fn of subscribers) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function setState(patch: Partial<TelegramAccountState>): void {
  state = { ...state, ...patch };
  emit();
}

function stopPolling(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function syncPolling(): void {
  const ch = state.challenge;
  if (!ch || Date.now() >= ch.expiresAt || subscribers.size === 0) {
    stopPolling();
    return;
  }
  if (pollTimer !== null) return;
  pollTimer = setInterval(() => {
    if (!state.challenge || Date.now() >= state.challenge.expiresAt || subscribers.size === 0) {
      stopPolling();
      if (state.challenge && Date.now() >= state.challenge.expiresAt) {
        setState({ challenge: null });
      }
      return;
    }
    void refreshTelegramAccount({ silent: true });
  }, POLL_INTERVAL_MS);
}

function bindWindowFocusListeners(): void {
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;
  const onReturn = () => {
    if (document.visibilityState === "hidden") return;
    if (subscribers.size > 0 && (state.challenge || waitingForChallengeCode)) {
      void refreshTelegramAccount({ silent: true });
    }
  };
  const onAuthChanged = () => {
    waitingForChallengeCode = null;
    stopPolling();
    initialized = false;
    setState({ status: null, challenge: null, error: null, loading: subscribers.size > 0 });
    if (subscribers.size > 0) {
      void refreshTelegramAccount();
    }
  };
  window.addEventListener("focus", onReturn);
  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("kandl-auth-changed", onAuthChanged);
}

export async function refreshTelegramAccount(opts?: { silent?: boolean }): Promise<TelegramUserStatus | null> {
  if (inflight) return inflight;
  if (!opts?.silent) {
    setState({ loading: state.status === null, error: null });
  }
  const prevStatus = state.status;
  const prevWaitingCode = waitingForChallengeCode;

  inflight = kandlAlertsApi
    .telegramStatus()
    .then((next) => {
      initialized = true;
      const serverPending =
        next.pendingChallenge && next.pendingChallenge.expiresAt > Date.now()
          ? next.pendingChallenge
          : null;

      // Detect live verification completion (either newly verified or switched chat ID)
      const justCompletedVerification =
        Boolean(prevWaitingCode) &&
        !serverPending &&
        next.verified &&
        (!prevStatus?.verified ||
          prevStatus.tgChatId !== next.tgChatId ||
          prevStatus.verifiedAt !== next.verifiedAt);

      if (justCompletedVerification) {
        waitingForChallengeCode = null;
        const label = next.tgUsername ? `@${next.tgUsername}` : `ID ${next.tgChatId}`;
        toast.success(
          "Telegram Verified & Connected",
          `${label} is now linked to ${next.userId || "your account"} for 24/7 private alerts.`,
        );
      } else if (serverPending) {
        waitingForChallengeCode = serverPending.code;
      } else if (next.verified) {
        waitingForChallengeCode = null;
      }

      setState({
        status: next,
        loading: false,
        error: null,
        challenge: serverPending,
      });
      syncPolling();
      return next;
    })
    .catch((err) => {
      initialized = true;
      const msg = err instanceof Error ? err.message : "Could not reach Kandl Hub";
      if (!opts?.silent) {
        setState({ loading: false, error: msg });
      }
      return null;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

export async function connectTelegramAccount(handle: string): Promise<TelegramLinkChallengeItem | null> {
  setState({ busy: true, error: null });
  try {
    const challenge = await kandlAlertsApi.createTelegramLink(handle.trim());
    waitingForChallengeCode = challenge.code;
    setState({
      busy: false,
      challenge,
      status: state.status ? { ...state.status, pendingChallenge: challenge } : state.status,
    });
    syncPolling();
    toast.info(
      "Confirmation link ready",
      `Open @${challenge.botUsername} and tap Start (or send /verify ${challenge.code}).`,
    );
    return challenge;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not create verification link";
    setState({ busy: false });
    toast.error("Invalid Telegram handle", msg);
    return null;
  }
}

export async function cancelPendingTelegramAccount(): Promise<void> {
  setState({ busy: true });
  try {
    const next = await kandlAlertsApi.cancelPendingTelegramLink();
    waitingForChallengeCode = null;
    setState({ busy: false, challenge: null, status: next });
    stopPolling();
  } catch {
    waitingForChallengeCode = null;
    setState({ busy: false, challenge: null });
    stopPolling();
  }
}

export async function unlinkTelegramAccount(): Promise<boolean> {
  setState({ busy: true });
  try {
    await kandlAlertsApi.unlinkTelegram();
    waitingForChallengeCode = null;
    stopPolling();
    setState({ busy: false, challenge: null });
    await refreshTelegramAccount({ silent: true });
    toast.info("Telegram disconnected", "Private alerts will no longer be sent to Telegram.");
    return true;
  } catch (err) {
    setState({ busy: false });
    toast.error("Disconnect failed", err instanceof Error ? err.message : "Could not unlink Telegram");
    return false;
  }
}

export async function updateTelegramPreferences(patch: {
  alertsEnabled?: boolean;
  broadcastOptIn?: boolean;
}): Promise<TelegramUserStatus | null> {
  setState({ busy: true });
  try {
    const next = await kandlAlertsApi.updateTelegramPrefs(patch);
    setState({ busy: false, status: next });
    if (patch.alertsEnabled !== undefined) {
      toast.success(
        patch.alertsEnabled ? "Telegram alerts enabled" : "Telegram alerts paused",
        patch.alertsEnabled
          ? "You will receive 24/7 price & drawing alerts on Telegram."
          : "Telegram alert delivery is paused until you re-enable it.",
      );
    } else if (patch.broadcastOptIn !== undefined) {
      toast.success(
        patch.broadcastOptIn ? "Announcements enabled" : "Announcements muted",
        patch.broadcastOptIn
          ? "You will receive Kandl product updates via Telegram."
          : "Product announcements muted. Your private chart alerts are unaffected.",
      );
    }
    return next;
  } catch (err) {
    setState({ busy: false });
    toast.error(
      "Update failed",
      err instanceof Error ? err.message : "Verify your Telegram account first to save preferences.",
    );
    return null;
  }
}

export async function sendTelegramTestMessage(): Promise<boolean> {
  setState({ busy: true });
  try {
    const res = await kandlAlertsApi.sendTest();
    setState({ busy: false });
    if (res.ok) {
      toast.success("Test sent to Telegram", "Delivered privately to your verified chat.");
      return true;
    }
    toast.error("Telegram test failed", res.error || "Connect & verify your Telegram account first.");
    return false;
  } catch (err) {
    setState({ busy: false });
    toast.error("Telegram test failed", err instanceof Error ? err.message : "Could not send test alert");
    return false;
  }
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  bindWindowFocusListeners();
  syncPolling();
  return () => {
    subscribers.delete(cb);
    if (subscribers.size === 0) {
      stopPolling();
    }
  };
}

function getSnapshot(): TelegramAccountState {
  return state;
}

export function useTelegramAccount() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!initialized && !inflight) {
      void refreshTelegramAccount();
    }
  }, []);

  return {
    ...snap,
    refresh: () => refreshTelegramAccount(),
    connect: connectTelegramAccount,
    cancelPending: cancelPendingTelegramAccount,
    unlink: unlinkTelegramAccount,
    updatePrefs: updateTelegramPreferences,
    sendTest: sendTelegramTestMessage,
  };
}
