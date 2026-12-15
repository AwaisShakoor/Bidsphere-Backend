import { prisma } from "../../config/db";
import stripe from "../../config/stripe";
import { PaymentErrors } from "./payment.errors";
import { Prisma } from "../../../generated/prisma/client";
import {
  sendPaymentReceivedBuyerEmail,
  sendPaymentReceivedSellerEmail,
} from "../../utils/mail";
import { emitNotificationNew } from "../realtime/realtime.server";

const PAYMENT_DEADLINE_HOURS = 48;

function getPlatformFeePercent() {
  return Number(process.env.PLATFORM_FEE_PERCENT) || 5;
}

function toCents(amount: number) {
  return Math.round(amount * 100);
}

async function createCheckoutSession(params: {
  itemId: string;
  title: string;
  amount: number;
  auctionId: string;
  buyerId: string;
  sellerId: string;
  customerEmail: string;
}) {
  return stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: params.customerEmail,
    payment_intent_data: {
      receipt_email: params.customerEmail,
    },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: toCents(params.amount),
          product_data: { name: params.title },
        },
      },
    ],
    success_url: `${process.env.FRONTEND_URL}/payments/success?itemId=${params.itemId}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${process.env.FRONTEND_URL}/payments/cancel?itemId=${params.itemId}`,
    metadata: {
      itemId: params.itemId,
      auctionId: params.auctionId,
      buyerId: params.buyerId,
      sellerId: params.sellerId,
    },
  });
}

async function expireCheckoutSession(sessionId: string) {
  try {
    await stripe.checkout.sessions.expire(sessionId);
  } catch {}
}

async function reuseOrReplaceCheckoutSession(
  payment: { itemId: string; stripePaymentIntentId: string },
  sessionParams: Parameters<typeof createCheckoutSession>[0],
) {
  const oldId = payment.stripePaymentIntentId;

  if (oldId.startsWith("cs_")) {
    try {
      const current = await stripe.checkout.sessions.retrieve(oldId);
      if (current.status === "open" && current.url) {
        return { payment, url: current.url };
      }
    } catch {}

    await expireCheckoutSession(oldId);
  }

  const session = await createCheckoutSession(sessionParams);
  const updated = await prisma.payment.update({
    where: { itemId: payment.itemId },
    data: { stripePaymentIntentId: session.id },
  });
  return { payment: updated, url: session.url };
}

export async function createCheckout(itemId: string, buyerId: string) {
  const item = await prisma.item.findUnique({
    where: { id: itemId },
    include: {
      auction: true,
      winner: { select: { email: true } },
      bids: {
        where: { status: "WON", bidderId: buyerId },
        take: 1,
      },
    },
  });

  if (!item) {
    throw new Error(PaymentErrors.ITEM_NOT_FOUND);
  }
  if (item.winnerId !== buyerId) {
    throw new Error(PaymentErrors.NOT_WINNER);
  }

  const winningBid = item.bids[0];
  if (!winningBid) {
    throw new Error(PaymentErrors.NO_WINNING_BID);
  }

  const existing = await prisma.payment.findUnique({
    where: { itemId },
  });

  if (existing?.status === "COMPLETED") {
    throw new Error(PaymentErrors.PAYMENT_ALREADY_COMPLETED);
  }

  if (existing?.status === "FAILED") {
    throw new Error(PaymentErrors.PAYMENT_EXPIRED);
  }

  if (existing?.status === "PENDING" && existing.paymentDeadline < new Date()) {
    await prisma.payment.update({
      where: { itemId },
      data: { status: "FAILED" },
    });
    throw new Error(PaymentErrors.PAYMENT_EXPIRED);
  }

  const amount = Number(winningBid.amount);
  const sessionParams = {
    itemId,
    title: item.title,
    amount,
    auctionId: item.auctionId,
    buyerId,
    sellerId: item.sellerId,
    customerEmail: item.winner!.email,
  };

  if (existing?.status === "PENDING") {
    return reuseOrReplaceCheckoutSession(existing, sessionParams);
  }

  const feePercent = getPlatformFeePercent();
  const platformFee = Number(((amount * feePercent) / 100).toFixed(2));
  const sellerPayout = Number((amount - platformFee).toFixed(2));
  const paymentDeadline = new Date(
    Date.now() + PAYMENT_DEADLINE_HOURS * 60 * 60 * 1000,
  );

  const session = await createCheckoutSession(sessionParams);

  try {
    const payment = await prisma.payment.create({
      data: {
        auctionId: item.auctionId,
        itemId,
        buyerId,
        sellerId: item.sellerId,
        amount,
        platformFee,
        sellerPayout,
        stripePaymentIntentId: session.id,
        status: "PENDING",
        paymentDeadline,
      },
    });
    return { payment, url: session.url };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      await expireCheckoutSession(session.id);

      const currentPayment = await prisma.payment.findUnique({
        where: { itemId },
      });
      if (!currentPayment) throw error;

      return reuseOrReplaceCheckoutSession(currentPayment, sessionParams);
    }
    throw error;
  }
}

export async function getItemPayment(itemId: string, userId: string) {
  const payment = await prisma.payment.findUnique({
    where: { itemId },
    include: {
      item: { select: { id: true, title: true } },
    },
  });

  if (!payment) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }

  if (payment.buyerId !== userId && payment.sellerId !== userId) {
    throw new Error(PaymentErrors.FORBIDDEN);
  }

  return payment;
}

export async function getMyPayments(buyerId: string) {
  return await prisma.payment.findMany({
    where: { buyerId },
    orderBy: { createdAt: "desc" },
    include: {
      item: { select: { id: true, title: true } },
      auction: { select: { id: true, title: true } },
    },
  });
}

export async function handleCheckoutCompleted(session: {
  id?: string;
  amount_total?: number | null;
  metadata?: Record<string, string> | null;
  payment_intent?: string | { id: string } | null;
}) {
  const itemId = session.metadata?.itemId;
  const buyerId = session.metadata?.buyerId;
  if (!itemId || !buyerId || !session.id || session.amount_total == null)
    return;

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  await prisma.payment.updateMany({
    where: {
      itemId,
      status: "PENDING",
      buyerId,
      stripePaymentIntentId: session.id,
      amount: session.amount_total / 100,
    },
    data: {
      status: "COMPLETED",
      deliveryStatus: "AWAITING_SHIPMENT",
      paidAt: new Date(),
      ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
    },
  });

  const payment = await prisma.payment.findUnique({
    where: { itemId },
    select: {
      auctionId: true,
      itemId: true,
      buyerId: true,
      sellerId: true,
      status: true,
      sellerPayout: true,
      stripeTransferId: true,
      amount: true,
      item: { select: { title: true } },
      seller: {
        select: { stripeAccountId: true, email: true, firstName: true },
      },
      buyer: { select: { email: true, firstName: true } },
    },
  });

  if (!payment || payment.status !== "COMPLETED") return;

  const pendingLeft = await prisma.payment.count({
    where: { auctionId: payment.auctionId, status: "PENDING" },
  });

  if (pendingLeft === 0) {
    await prisma.auction.update({
      where: { id: payment.auctionId },
      data: { status: "COMPLETED" },
    });
  }

  const title = payment.item.title;

  try {
    const buyerNotification = await prisma.notification.create({
      data: {
        userId: payment.buyerId,
        type: "AUCTION_WON",
        title: "Payment Successful",
        message: `Your payment for "${title}" is complete.`,
        auctionId: payment.auctionId,
        itemId: payment.itemId,
      },
    });
    emitNotificationNew(buyerNotification.userId, buyerNotification);
  } catch (err) {
    console.error("Buyer notification failed:", err);
  }

  try {
    const sellerNotification = await prisma.notification.create({
      data: {
        userId: payment.sellerId,
        type: "AUCTION_SOLD",
        title: "Buyer paid — ship item",
        message: `Buyer paid for "${title}". Mark as shipped when you send it.`,
        auctionId: payment.auctionId,
        itemId: payment.itemId,
      },
    });
    emitNotificationNew(sellerNotification.userId, sellerNotification);
  } catch (err) {
    console.error("Seller notification failed:", err);
  }

  try {
    await sendPaymentReceivedBuyerEmail(
      payment.buyer.email,
      payment.buyer.firstName,
      payment.item.title,
      payment.itemId,
      Number(payment.amount),
    );
  } catch (err) {
    console.error("Buyer email failed:", err);
  }

  try {
    await sendPaymentReceivedSellerEmail(
      payment.seller.email,
      payment.seller.firstName,
      payment.item.title,
      payment.itemId,
      Number(payment.amount),
      Number(payment.sellerPayout),
    );
  } catch (err) {
    console.error("Seller email failed:", err);
  }
}

export async function getMyPayouts(sellerId: string) {
  return await prisma.payment.findMany({
    where: { sellerId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      amount: true,
      platformFee: true,
      sellerPayout: true,
      currency: true,
      status: true,
      stripeTransferId: true,
      deliveryStatus: true,
      shippedAt: true,
      trackingNote: true,
      paidAt: true,
      createdAt: true,
      item: { select: { id: true, title: true } },
      auction: { select: { id: true, title: true } },
      buyer: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    },
  });
}

export async function confirmCheckout(
  itemId: string,
  buyerId: string,
  sessionIdFromClient: string,
) {
  const payment = await prisma.payment.findUnique({
    where: { itemId },
  });

  if (!payment) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }
  if (payment.buyerId !== buyerId) {
    throw new Error(PaymentErrors.FORBIDDEN);
  }

  if (payment.status === "COMPLETED") {
    return payment;
  }
  if (payment.status === "FAILED") {
    throw new Error(PaymentErrors.PAYMENT_EXPIRED);
  }

  const sessionId = sessionIdFromClient?.startsWith("cs_")
    ? sessionIdFromClient
    : payment.stripePaymentIntentId;
  if (!sessionId?.startsWith("cs_")) {
    throw new Error(PaymentErrors.INVALID_SESSION);
  }

  const session = await stripe.checkout.sessions.retrieve(sessionId);

  if (session.metadata?.itemId && session.metadata.itemId !== itemId) {
    throw new Error(PaymentErrors.FORBIDDEN);
  }

  if (session.payment_status !== "paid") {
    throw new Error(PaymentErrors.PAYMENT_NOT_PAID);
  }

  await handleCheckoutCompleted({
    id: session.id,
    amount_total: session.amount_total,
    metadata: (session.metadata as Record<string, string> | null) ?? {
      itemId,
      buyerId,
    },
    payment_intent: session.payment_intent,
  });

  const updated = await prisma.payment.findUnique({ where: { itemId } });
  if (!updated) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }
  return updated;
}

export async function markAsShipper(
  itemId: string,
  sellerId: string,
  trackingNote?: string,
) {
  const payment = await prisma.payment.findUnique({ where: { itemId } });
  if (!payment) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }
  if (payment.sellerId !== sellerId) {
    throw new Error(PaymentErrors.FORBIDDEN);
  }
  if (payment.status === "REFUNDED" || payment.deliveryStatus === "REFUNDED") {
    throw new Error(PaymentErrors.REFUND_NOT_ALLOWED);
  }

  if (
    payment.deliveryStatus === "SHIPPED" ||
    payment.deliveryStatus === "DELIVERED"
  ) {
    throw new Error(PaymentErrors.ALREADY_SHIPPED);
  }

  if (payment.deliveryStatus !== "AWAITING_SHIPMENT") {
    throw new Error(PaymentErrors.INVALID_DELIVERY_STATE);
  }

  const updated = await prisma.payment.update({
    where: { itemId },
    data: {
      deliveryStatus: "SHIPPED",
      shippedAt: new Date(),
      trackingNote,
    },
  });

  try {
    const shippedNotification = await prisma.notification.create({
      data: {
        userId: payment.buyerId,
        type: "ITEM_SHIPPED",
        title: "Item shipped",
        message: trackingNote
          ? `Your item was shipped. Note: ${trackingNote}`
          : "Your item was marked as shipped.",
        auctionId: payment.auctionId,
        itemId: payment.itemId,
      },
    });
    emitNotificationNew(shippedNotification.userId, shippedNotification);
  } catch (err) {
    console.error("Buyer notification failed:", err);
  }

  return updated;
}

export async function markAsDelivered(buyerId: string, itemId: string) {
  const payment = await prisma.payment.findUnique({
    where: { itemId },
    include: {
      item: { select: { title: true } },
      seller: { select: { stripeAccountId: true } },
    },
  });
  if (!payment) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }
  if (payment.buyerId !== buyerId) {
    throw new Error(PaymentErrors.FORBIDDEN);
  }
  if (payment.status !== "COMPLETED") {
    throw new Error(PaymentErrors.INVALID_DELIVERY_STATE);
  }
  if (payment.deliveryStatus !== "SHIPPED") {
    throw new Error(PaymentErrors.INVALID_DELIVERY_STATE);
  }

  await prisma.payment.update({
    where: { itemId },
    data: {
      deliveryStatus: "DELIVERED",
      deliveredAt: new Date(),
    },
  });

  try {
    const deliveredNotification = await prisma.notification.create({
      data: {
        userId: payment.sellerId,
        type: "ITEM_DELIVERED",
        title: "Item delivered",
        message: `Your item "${payment.item.title}" has been delivered.`,
        auctionId: payment.auctionId,
        itemId: payment.itemId,
      },
    });
    emitNotificationNew(deliveredNotification.userId, deliveredNotification);
  } catch (err) {
    console.error("Seller notification failed:", err);
  }

  if (!payment.stripeTransferId && payment.seller.stripeAccountId) {
    const transfer = await stripe.transfers.create(
      {
        amount: toCents(Number(payment.sellerPayout)),
        currency: "usd",
        destination: payment.seller.stripeAccountId,
      },
      { idempotencyKey: `transfer-${payment.id}` },
    );

    await prisma.payment.updateMany({
      where: { id: payment.id, stripeTransferId: null },
      data: { stripeTransferId: transfer.id },
    });
    return prisma.payment.findUnique({ where: { itemId } });
  }
  if (!payment.seller.stripeAccountId) {
    throw new Error(PaymentErrors.STRIPE_NOT_CONNECTED);
  }
  return prisma.payment.findUnique({ where: { itemId } });
}

export async function adminFullRefund(itemId: string) {
  const payment = await prisma.payment.findUnique({
    where: { itemId },
    include: { item: { select: { title: true } } },
  });

  if (!payment) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }
  if (payment.status === "REFUNDED") {
    throw new Error(PaymentErrors.ALREADY_REFUNDED);
  }
  if (payment.status !== "COMPLETED") {
    throw new Error(PaymentErrors.PAYMENT_NOT_PAID);
  }
  // Final rule: only before ship
  if (payment.deliveryStatus !== "AWAITING_SHIPMENT") {
    throw new Error(PaymentErrors.REFUND_NOT_ALLOWED);
  }

  let paymentIntentId = payment.stripePaymentIntentId;

  if (paymentIntentId.startsWith("cs_")) {
    const session = await stripe.checkout.sessions.retrieve(paymentIntentId);
    const pi = session.payment_intent;
    paymentIntentId = typeof pi === "string" ? pi : (pi?.id ?? "");
    if (!paymentIntentId) {
      throw new Error(PaymentErrors.INVALID_SESSION);
    }
  }

  try {
    await stripe.refunds.create({
      payment_intent: paymentIntentId,
      reason: "requested_by_customer",
    });
  } catch (err) {
    console.error("Stripe refund failed", err);
    throw new Error(PaymentErrors.REFUND_FAILED);
  }

  const amount = Number(payment.amount);

  const updated = await prisma.payment.update({
    where: { itemId },
    data: {
      status: "REFUNDED",
      deliveryStatus: "REFUNDED",
      refundAmount: amount,
      refundReason: payment.refundRequestReason,
      refundedAt: new Date(),
      refundRequestedAt: null,
      refundRequestReason: null,
    },
  });

  await prisma.item.update({
    where: { id: payment.itemId },
    data: { winnerId: null },
  });

  const pendingLeft = await prisma.payment.count({
    where: { auctionId: payment.auctionId, status: "PENDING" },
  });

  const completedLeft = await prisma.payment.count({
    where: { auctionId: payment.auctionId, status: "COMPLETED" },
  });

  if(pendingLeft === 0 && completedLeft === 0) {
    await prisma.auction.update({
      where: { id: payment.auctionId },
      data: { status: "NO_SALE" },
    });
  }

  const title = payment.item.title;
  try {
    const buyerNotification = await prisma.notification.create({
      data: {
        userId: payment.buyerId,
        type: "PAYMENT_REFUNDED",
        title: "Payment refunded",
        message: `Your payment for "${title}" was refunded.`,
        auctionId: payment.auctionId,
        itemId: payment.itemId,
      },
    });
    emitNotificationNew(buyerNotification.userId, buyerNotification);
    const sellerNotification = await prisma.notification.create({
      data: {
        userId: payment.sellerId,
        type: "PAYMENT_REFUNDED",
        title: "Order refunded",
        message: `Payment for "${title}" was refunded by admin.`,
        auctionId: payment.auctionId,
        itemId: payment.itemId,
      },
    });
    emitNotificationNew(sellerNotification.userId, sellerNotification);
  } catch (err) {
    console.error("Refund notification failed:", err);
  }

  return updated;
}

export async function requestRefund(
  itemId: string,
  buyerId: string,
  reason: string,
) {
  const payment = await prisma.payment.findUnique({
    where: { itemId },
  });

  if (!payment) {
    throw new Error(PaymentErrors.PAYMENT_NOT_FOUND);
  }
  if (payment.buyerId !== buyerId) {
    throw new Error(PaymentErrors.FORBIDDEN);
  }
  if (payment.status === "REFUNDED") {
    throw new Error(PaymentErrors.ALREADY_REFUNDED);
  }
  if (payment.status !== "COMPLETED") {
    throw new Error(PaymentErrors.PAYMENT_NOT_PAID);
  }
  if (payment.deliveryStatus !== "AWAITING_SHIPMENT") {
    throw new Error(PaymentErrors.REFUND_NOT_ALLOWED);
  }
  if (payment.refundRequestedAt) {
    throw new Error(PaymentErrors.REFUND_ALREADY_REQUESTED);
  }

  return prisma.payment.update({
    where: { itemId },
    data: {
      refundRequestedAt: new Date(),
      refundRequestReason: reason,
    },
  });
}
