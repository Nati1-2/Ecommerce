import mongoose, { Schema, Document } from 'mongoose';

export interface IWebhookEvent extends Document {
  stripeEventId: string;
  eventType: string;
  orderId?: string;
  processedAt: Date;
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
    orderId: {
      type: String,
      trim: true,
    },
    processedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
  }
);

export const WebhookEvent = mongoose.model<IWebhookEvent>('WebhookEvent', WebhookEventSchema);
