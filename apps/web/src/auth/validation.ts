/** Shared sign-up / login form validation. Mirrors the hub rules in
 *  apps/hub/src/services/auth.ts so the dialog can fail fast client-side;
 *  the hub remains the authority. */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const NAME_MAX_LENGTH = 80;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type AuthMode = "signup" | "login";

export interface AuthFormValues {
  name: string;
  email: string;
  password: string;
}

export type AuthFormErrors = Partial<Record<"name" | "email" | "password", string>>;

export function validateAuthForm(mode: AuthMode, values: AuthFormValues): AuthFormErrors {
  const errors: AuthFormErrors = {};
  const email = values.email.trim();
  if (!email) {
    errors.email = "Enter your email address.";
  } else if (email.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(email)) {
    errors.email = "Enter a valid email address.";
  }
  if (!values.password) {
    errors.password = "Enter your password.";
  } else if (mode === "signup" && values.password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  } else if (values.password.length > PASSWORD_MAX_LENGTH) {
    errors.password = `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (values.name.trim().length > NAME_MAX_LENGTH) {
    errors.name = `Name must be at most ${NAME_MAX_LENGTH} characters.`;
  }
  return errors;
}

export function hasAuthFormErrors(errors: AuthFormErrors): boolean {
  return Object.keys(errors).length > 0;
}
