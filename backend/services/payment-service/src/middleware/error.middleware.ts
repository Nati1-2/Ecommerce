import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';

export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  logger.error('Error caught in Payment Service middleware:', err);

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Validation Error',
      errors: err.errors
    });
    return;
  }

  const errorObj = err as { statusCode?: number; status?: number; message?: string };
  const statusCode = errorObj?.statusCode || errorObj?.status || 500;
  const isProd = process.env.NODE_ENV === 'production';
  const message =
    statusCode >= 500 && isProd
      ? 'Internal Server Error'
      : errorObj?.message || 'Internal Server Error';

  res.status(statusCode).json({
    success: false,
    message
  });
};
