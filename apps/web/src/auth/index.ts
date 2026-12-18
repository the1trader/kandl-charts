export { AuthDialog, type AuthDialogProps } from "./AuthDialog.tsx";
export { OPEN_PROFILE_EVENT, ProfileDialog, dispatchOpenProfile } from "./ProfileDialog.tsx";
export {
  AuthGateProvider,
  REQUIRE_AUTH_EVENT,
  dispatchRequireAuth,
  useAuthGate,
  type AuthGate,
} from "./AuthGate.tsx";
export {
  AuthApiError,
  HUB_UNAVAILABLE_MESSAGE,
  authClient,
  getStoredAccessToken,
  type AuthSession,
  type AuthUser,
  type MeResponse,
  type OkResult,
  type RegisterResult,
} from "./authClient.ts";
export {
  AUTH_CHANGED_EVENT,
  SESSION_TOKEN_KEY,
  SESSION_USER_KEY,
  getAuthState,
  getSessionToken,
  isAuthedStatus,
  useKandlAuthStore,
  type AuthStatus,
  type AuthStoreState,
  type RegisterOutcome,
} from "./authStore.ts";
export {
  hasAuthFormErrors,
  validateAuthForm,
  validateUsername,
  type AuthFormErrors,
  type AuthFormValues,
  type AuthMode,
} from "./validation.ts";
