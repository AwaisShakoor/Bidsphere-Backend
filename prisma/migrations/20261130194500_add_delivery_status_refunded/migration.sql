-- Terminal fulfillment state after admin/full refund (idempotent).
ALTER TYPE "delivery_status" ADD VALUE IF NOT EXISTS 'refunded';
