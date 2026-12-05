import dotenv from 'dotenv';
dotenv.config();

const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || '';
if (process.env.NODE_ENV === 'production' && jwtSecret.length < 32) {
  throw new Error('FATAL: JWT_ACCESS_SECRET (min 32 chars) must be configured in production.');
}

export const config = {
  port: parseInt(process.env.PORT || '8002', 10),
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/user_db',
  jwtSecret: jwtSecret || 'dev-only-insecure-secret-do-not-use-in-prod',
  authServiceUrl: process.env.AUTH_SERVICE_URL || 'http://localhost:8001',
  rabbitMqUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672'
};
