import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';

export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const errorObj = err as { message?: string; stack?: string; name?: string; path?: string; statusCode?: number };
  logger.error('Error caught in middleware:', {
    message: errorObj?.message,
    stack: errorObj?.stack,
    name: errorObj?.name
  });

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: err.errors.map((e) => ({
        path: e.path.join('.'),
        message: e.message
      }))
    });
    return;
  }

  // Handle mongoose validation/cast errors
  if (errorObj?.name === 'ValidationError') {
    res.status(400).json({
      success: false,
      message: errorObj.message || 'Validation failed'
    });
    return;
  }

  if (errorObj?.name === 'CastError') {
    res.status(400).json({
      success: false,
      message: `Invalid format for field ${errorObj.path || 'parameter'}`
    });
    return;
  }

  // Fallback to 500
  const status = errorObj?.statusCode || 500;
  const isProd = process.env.NODE_ENV === 'production';
  res.status(status).json({
    success: false,
    message: status >= 500 && isProd ? 'Internal Server Error' : (errorObj?.message || 'Internal Server Error')
  });
};
