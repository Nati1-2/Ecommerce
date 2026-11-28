import mongoose, { Schema, Document } from 'mongoose';

export type WebhookProcessingStatus = 'PROCESSING' | 'PROCESSED' | 'FAILED';

export interface IWebhookEvent extends Document {
  stripeEventId: string;
  eventType: string;
  status: WebhookProcessingStatus;
  orderId?: string;
  attempts: number;
  lastError?: string;
  processedAt?: Date;
}

const WebhookEventSchema: Schema = new Schema(
  {
    stripeEventId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      required: true,
      enum: ['PROCESSING', 'PROCESSED', 'FAILED'],
      default: 'PROCESSING',
      index: true,
    },
    orderId: {
      type: String,
      trim: true,
    },
    attempts: {
      type: Number,
      default: 1,
    },
    lastError: {
      type: String,
    },
    processedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

export const WebhookEvent = mongoose.model<IWebhookEvent>('WebhookEvent', WebhookEventSchema);
