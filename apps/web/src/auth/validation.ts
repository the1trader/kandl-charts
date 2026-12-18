/** Shared sign-up / login form validation. Mirrors the hub rules in
 *  apps/hub/src/services/auth.ts so the dialog can fail fast client-side;
 *  the hub remains the authority. */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const NAME_MAX_LENGTH = 80;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type AuthMode = "signup" | "login" | "forgot" | "reset";

export interface AuthFormValues {
  name: string;
  username?: string;
  email: string;
  password: string;
}

export type AuthFormErrors = Partial<
  Record<"name" | "username" | "email" | "password", string>
>;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

/** Mirrors the hub username rule: 3–20 chars, lowercase letters, digits,
 *  underscore. Empty is allowed where the field is optional. */
export function validateUsername(username: string, required = false): string | undefined {
  const value = username.trim().toLowerCase();
  if (!value) return required ? "Choose a username." : undefined;
  if (!USERNAME_RE.test(value)) {
    return "3–20 characters: lowercase letters, numbers and underscores only.";
  }
  return undefined;
}

export function validateAuthForm(mode: AuthMode, values: AuthFormValues): AuthFormErrors {
  const errors: AuthFormErrors = {};
  const email = values.email.trim();
  if (mode !== "reset") {
  if (!email) {
    errors.email = "Enter your email address.";
  } else if (email.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(email)) {
    errors.email = "Enter a valid email address.";
  }
  }
  if (mode === "forgot") return errors;
  if (!values.password) {
    errors.password = "Enter your password.";
  } else if ((mode === "signup" || mode === "reset") && values.password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  } else if (values.password.length > PASSWORD_MAX_LENGTH) {
    errors.password = `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (values.name.trim().length > NAME_MAX_LENGTH) {
    errors.name = `Name must be at most ${NAME_MAX_LENGTH} characters.`;
  }
  if (mode === "signup" && values.username !== undefined) {
    const usernameError = validateUsername(values.username);
    if (usernameError) errors.username = usernameError;
  }
  return errors;
}

export function hasAuthFormErrors(errors: AuthFormErrors): boolean {
  return Object.keys(errors).length > 0;
}

export interface AccessRequestFormValues {
  name: string;
  email: string;
  telegram: string;
  note: string;
}

export type AccessRequestFormErrors = Partial<Record<"name" | "email", string>>;

/** Landing request-access form: name + valid email required, telegram and
 *  note optional. Mirrors the hub's POST /api/access-requests rules; the
 *  hub remains the authority and its error text is shown verbatim. */
export function validateAccessRequestForm(
  values: AccessRequestFormValues,
): AccessRequestFormErrors {
  const errors: AccessRequestFormErrors = {};
  const name = values.name.trim();
  if (!name) {
    errors.name = "Enter your name.";
  } else if (name.length > NAME_MAX_LENGTH) {
    errors.name = `Name must be at most ${NAME_MAX_LENGTH} characters.`;
  }
  const email = values.email.trim();
  if (!email) {
    errors.email = "Enter your email address.";
  } else if (email.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(email)) {
    errors.email = "Enter a valid email address.";
  }
  return errors;
}
