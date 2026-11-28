import dotenv from 'dotenv';
dotenv.config();

if (process.env.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET && !process.env.JWT_ACCESS_SECRET) {
    throw new Error('FATAL: JWT_ACCESS_SECRET environment variable is missing in production.');
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error('FATAL: STRIPE_SECRET_KEY environment variable is missing in production.');
  }
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    throw new Error('FATAL: STRIPE_WEBHOOK_SECRET environment variable is missing in production.');
  }
  if (!process.env.ORDER_SERVICE_URL) {
    throw new Error('FATAL: ORDER_SERVICE_URL environment variable is missing in production.');
  }
}

export const env = {
  PORT: process.env.PORT || 8007,
  NODE_ENV: process.env.NODE_ENV || 'development',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/payment_db',
  RABBITMQ_URL: process.env.RABBITMQ_URL || 'amqp://localhost:5672',
  JWT_SECRET: process.env.JWT_SECRET || process.env.JWT_ACCESS_SECRET || 'dev_secret_only_for_local_development_testing_min_32_chars',
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
  STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || process.env.STRIPE_PUBLISHABLE_KEY || '',
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000'
};
