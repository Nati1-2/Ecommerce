import dotenv from 'dotenv';

dotenv.config();

const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || '';
if (process.env.NODE_ENV === 'production' && jwtSecret.length < 32) {
  throw new Error('FATAL: JWT_ACCESS_SECRET (min 32 chars) must be configured in production.');
}

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '8011', 10),
  MONGODB_URI: process.env.MONGO_URI || 'mongodb://localhost:27017/ecommerce_inventory',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  RABBITMQ_URL: process.env.RABBITMQ_URL || 'amqp://localhost:5672',
  JWT_SECRET: jwtSecret || 'dev-only-insecure-secret-do-not-use-in-prod'
};
