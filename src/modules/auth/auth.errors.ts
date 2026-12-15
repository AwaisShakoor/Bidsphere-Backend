import { Response } from "express";

export const AuthErrors = {
  USER_ALREADY_EXISTS: "User already exists",
  INVALID_EMAIL_OR_PASSWORD: "Invalid email or password",
  EMAIL_NOT_VERIFIED: "EMAIL_NOT_VERIFIED",
  UNAUTHORIZED: "Unauthorized",
  USER_NOT_FOUND: "User not found",
  INVALID_ROLE: "Invalid role",
  JWT_SECRET_NOT_SET: "JWT_SECRET is not set",
  CANNOT_SWITCH_ADMIN: "Cannot switch admin role",
} as const;

export function handleAuthError(error: unknown, res: Response) {
  const message =
    error instanceof Error ? error.message : "Internal server error";

  if (message === AuthErrors.USER_ALREADY_EXISTS) {
    return res.status(400).json({ message });
  }

  if (message === AuthErrors.INVALID_ROLE) {
    return res.status(400).json({ message });
  }

  if (message === AuthErrors.INVALID_EMAIL_OR_PASSWORD) {
    return res.status(401).json({ message: AuthErrors.INVALID_EMAIL_OR_PASSWORD });
  }

  if (message === AuthErrors.EMAIL_NOT_VERIFIED) {
    return res.status(403).json({
      message: "Email not verified. Please verify OTP to continue.",
      code: "EMAIL_NOT_VERIFIED",
    });
  }

  if (message === AuthErrors.CANNOT_SWITCH_ADMIN) {
    return res.status(403).json({ message: AuthErrors.CANNOT_SWITCH_ADMIN });
  }

  if (message === AuthErrors.UNAUTHORIZED) {
    return res.status(401).json({ message: AuthErrors.UNAUTHORIZED });
  }

  if (message === AuthErrors.USER_NOT_FOUND) {
    return res.status(404).json({ message });
  }

  console.error(error);
  return res.status(500).json({ message: "Internal server error" });
}
