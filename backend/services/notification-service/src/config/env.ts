import dotenv from 'dotenv';
dotenv.config();

const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || '';
if (process.env.NODE_ENV === 'production' && jwtSecret.length < 32) {
  throw new Error('FATAL: JWT_ACCESS_SECRET (min 32 chars) must be configured in production.');
}

export const env = {
  PORT: process.env.PORT || 8008,
  NODE_ENV: process.env.NODE_ENV || 'development',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/notification_db',
  RABBITMQ_URL: process.env.RABBITMQ_URL || 'amqp://localhost:5672',
  JWT_SECRET: jwtSecret || 'dev-only-insecure-secret-do-not-use-in-prod'
};
