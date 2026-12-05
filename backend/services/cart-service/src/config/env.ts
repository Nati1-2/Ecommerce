import dotenv from 'dotenv';
dotenv.config();

const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || '';
if (process.env.NODE_ENV === 'production' && jwtSecret.length < 32) {
  throw new Error('FATAL: JWT_ACCESS_SECRET (min 32 chars) must be configured in production.');
}

export const env = {
  PORT: process.env.PORT || 8005,
  NODE_ENV: process.env.NODE_ENV || 'development',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  JWT_SECRET: jwtSecret || 'dev-only-insecure-secret-do-not-use-in-prod'
};
