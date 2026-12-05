import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger.js';

export const errorMiddleware = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  logger.error('Error in Product Service pipeline:', err);

  const errorObj = err as { statusCode?: number; message?: string };
  const statusCode = typeof errorObj?.statusCode === 'number' ? errorObj.statusCode : 500;
  const isProd = process.env.NODE_ENV === 'production';
  const message =
    statusCode >= 500 && isProd
      ? 'Internal Server Error'
      : errorObj?.message || 'Internal Server Error';

  res.status(statusCode).json({
    success: false,
    errors: [{ message }]
  });
};
