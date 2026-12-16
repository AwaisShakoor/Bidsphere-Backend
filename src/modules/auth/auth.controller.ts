import {
  forgotPassword,
  getMe,
  loginUser,
  logoutUser,
  refreshToken,
  registerUser,
  resendVerificationOtp,
  resetPassword,
  switchUserRole,
  verifyEmail,
  verifyPasswordResetOtp,
} from "./auth.service";
import { AuthErrors, handleAuthError } from "./auth.errors";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { loginDto } from "./dto/login.dto";
import { RegisterDto } from "./dto/register.dto";
import { Request, Response } from "express";
import { ResetPasswordDto } from "./dto/reset-password.dto";
import { ResendVerificationDto } from "./dto/resend-verification.dto";
import { VerifyEmailDto } from "./dto/verify-email.dto";
import { VerifyResetOtpDto } from "./dto/verify-reset-otp.dto";

function setAuthCookie(res: Response, token: string, refreshToken: string) {
  const isProd = process.env.NODE_ENV === "production";

  res.cookie("accessToken", token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    maxAge: 15 * 60 * 1000,
  });

  res.cookie("refreshToken", refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    maxAge: 60 * 60 * 24 * 7 * 1000,
  });
}

export async function refresh(req: Request, res: Response) {
  try {
    const refreshTokenCookie = req.cookies.refreshToken;
    if (!refreshTokenCookie) {
      return res.status(401).json({ message: AuthErrors.UNAUTHORIZED });
    }
    const result = await refreshToken(refreshTokenCookie);
    setAuthCookie(res, result.token, result.refreshToken);
    return res.status(200).json({
      message: "Token refreshed successfully",
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function register(req: Request, res: Response) {
  try {
    const data = req.body as RegisterDto;
    const result = await registerUser(data);
    return res.status(201).json(result);
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function verifyEmailHandler(req: Request, res: Response) {
  try {
    const data = req.body as VerifyEmailDto;
    const result = await verifyEmail(data);
    if (!result.success) {
      return res.status(400).json({ message: result.message });
    }
    setAuthCookie(res, result.token, result.refreshToken);
    return res.status(200).json({
      message: result.message,
      user: result.user,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function resendVerificationHandler(req: Request, res: Response) {
  try {
    const data = req.body as ResendVerificationDto;
    const result = await resendVerificationOtp(data.email);
    if (!result.success) {
      const status = result.message === "User not found" ? 404 : 400;
      return res.status(status).json({ message: result.message });
    }
    return res.status(200).json({
      message: result.message,
      code: result.code,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function login(req: Request, res: Response) {
  try {
    const data = req.body as loginDto;
    const result = await loginUser(data);
    setAuthCookie(res, result.token, result.refreshToken);
    return res.status(200).json({
      message: "User Login successfully",
      user: result.user,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function logout(req: Request, res: Response) {
  try {
    await logoutUser(req.cookies.refreshToken);
    const isProd = process.env.NODE_ENV === "production";
    res.clearCookie("accessToken", {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? "none" : "lax",
    });
    res.clearCookie("refreshToken", {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? "none" : "lax",
    });
    return res.status(200).json({
      message: "User Logout successfully",
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function me(req: Request, res: Response) {
  try {
    const user = await getMe(req.user!.userId);
    return res.status(200).json({
      message: "User details",
      user,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function forgotPasswordHandler(req: Request, res: Response) {
  try {
    const data = req.body as ForgotPasswordDto;
    const result = await forgotPassword(data);
    if (!result.success) {
      return res.status(400).json({
        message: result.message,
      });
    }
    return res.status(200).json({ message: result.message });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function verifyResetOtpHandler(req: Request, res: Response) {
  try {
    const data = req.body as VerifyResetOtpDto;
    const result = await verifyPasswordResetOtp(data);
    if (!result.success) {
      return res.status(400).json({ message: result.message });
    }
    return res.status(200).json({
      message: result.message,
      resetToken: result.resetToken,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function resetPasswordHandler(req: Request, res: Response) {
  try {
    const data = req.body as ResetPasswordDto;
    const result = await resetPassword(data);
    if (!result.success) {
      return res.status(400).json({ message: result.message });
    }
    setAuthCookie(res, result.token, result.refreshToken);
    return res.status(200).json({
      message: result.message,
      user: result.user,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}

export async function switchUserRoleHandler(req: Request, res: Response) {
  try {
    const role = req.body?.role as "BUYER" | "SELLER";
    if (role !== "BUYER" && role !== "SELLER") {
      return res.status(400).json({ message: AuthErrors.INVALID_ROLE });
    }

    const result = await switchUserRole(req.user!.userId, role);
    setAuthCookie(res, result.token, result.refreshToken);

    return res.status(200).json({
      message: "User role switched successfully",
      user: result.user,
    });
  } catch (error) {
    return handleAuthError(error, res);
  }
}
