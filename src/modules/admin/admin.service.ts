import { prisma } from "../../config/db";
import {
  sendAuctionApprovedEmail,
  sendAuctionRejectedEmail,
} from "../../utils/mail";
import { emitNotificationNew } from "../realtime/realtime.server";

export async function getUsers() {
  return prisma.user.findMany({
    where: {
      role: { in: ["SELLER", "BUYER"] },
    },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getAllAuctions() {
  return prisma.auction.findMany({
    where: {
      status: { in: ["PENDING_APPROVAL", "LIVE", "REJECTED", "COMPLETED"] },
    },
    select: {
      id: true,
      status: true,
      title: true,
      description: true,
      startTime: true,
      endTime: true,
      rejectionReason: true,
      createdAt: true,
      seller: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      items: {
        select: {
          id: true,
          title: true,
          startingPrice: true,
          images: {
            select: {
              id: true,
              url: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getAuctionById(auctionId: string) {
  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
    select: {
      id: true,
      status: true,
      title: true,
      description: true,
      startTime: true,
      endTime: true,
      rejectionReason: true,
      createdAt: true,
      seller: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      items: {
        select: {
          id: true,
          title: true,
          description: true,
          itemCondition: true,
          startingPrice: true,
          reservePrice: true,
          shippingType: true,
          shippingCost: true,
          shippingEstimatedDays: true,
          category: {
            select: {
              id: true,
              name: true,
            },
          },
          images: {
            select: {
              id: true,
              url: true,
            },
          },
        },
      },
    },
  });
  return auction;
}

export const EXPIRED_TIMES_REASON =
  "Auction times expired while waiting for approval. Please set a new start and end time and resubmit the auction.";

export async function approveAuction(auctionId: string) {
  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
  });

  if (!auction) {
    throw new Error("Auction not found");
  }

  if (auction.status !== "PENDING_APPROVAL") {
    throw new Error("Auction is not pending approval");
  }

  const now = new Date();

  if (auction.endTime <= now) {
    await prisma.auction.update({
      where: { id: auctionId },
      data: { status: "REJECTED", rejectionReason: EXPIRED_TIMES_REASON },
    });
    throw new Error(EXPIRED_TIMES_REASON);
  }

  const status = auction.startTime <= now ? "LIVE" : "SCHEDULED";

  const updated = await prisma.auction.update({
    where: { id: auctionId },
    data: { status },
    select: {
      id: true,
      status: true,
      title: true,
      sellerId: true,
      startTime: true,
      seller: {
        select: { firstName: true, email: true },
      },
    },
  });

  const notification = await prisma.notification.create({
    data: {
      userId: updated.sellerId,
      type: "AUCTION_APPROVED",
      title: "Auction approved",
      message: `Your auction "${updated.title}" has been approved.`,
    },
  });
  emitNotificationNew(notification.userId, notification);

  if (updated.seller) {
    try {
      await sendAuctionApprovedEmail(
        updated.seller.email,
        updated.seller.firstName,
        updated.title,
        updated.id,
        updated.status as "LIVE" | "SCHEDULED",
        updated.startTime,
      );
    } catch (error) {
      console.error("Auction approved email failed:", error);
    }
  }
  return {
    id: updated.id,
    status: updated.status,
    title: updated.title,
  };
}

export async function rejectAuction(
  auctionId: string,
  rejectionReason: string,
) {
  if (!rejectionReason?.trim()) {
    throw new Error("Rejection reason is required");
  }

  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
  });

  if (!auction) {
    throw new Error("Auction not found");
  }

  if (auction.status !== "PENDING_APPROVAL") {
    throw new Error("Auction is not pending approval");
  }

  const updated = await prisma.auction.update({
    where: { id: auctionId },
    data: { status: "REJECTED", rejectionReason: rejectionReason },
    select: {
      id: true,
      status: true,
      title: true,
      rejectionReason: true,
      sellerId: true,
      seller: {
        select: { firstName: true, email: true },
      },
    },
  });

  const notification = await prisma.notification.create({
    data: {
      userId: updated.sellerId,
      type: "AUCTION_REJECTED",
      title: "Auction rejected",
      message: `Your auction "${updated.title}" has been rejected.`,
    },
  });
  emitNotificationNew(notification.userId, notification);

  if (updated.seller) {
    try {
      await sendAuctionRejectedEmail(
        updated.seller.email,
        updated.seller.firstName,
        updated.title,
        updated.id,
        updated.rejectionReason ?? rejectionReason,
      );
    } catch (error) {
      console.error("Auction rejected email failed:", error);
    }
  }

  return {
    id: updated.id,
    status: updated.status,
    title: updated.title,
    rejectionReason: updated.rejectionReason,
  };
}

export async function getOverviews() {
  const [
    pendingApproval,
    scheduledAuctions,
    activeAuctions,
    rejectedAuctions,
    completedAuctions,
    sellers,
    buyers,
  ] = await Promise.all([
    prisma.auction.count({ where: { status: "PENDING_APPROVAL" } }),
    prisma.auction.count({ where: { status: "SCHEDULED" } }),
    prisma.auction.count({ where: { status: "LIVE" } }),
    prisma.auction.count({ where: { status: "REJECTED" } }),
    prisma.auction.count({ where: { status: "COMPLETED" } }),
    prisma.user.count({ where: { role: "SELLER" } }),
    prisma.user.count({ where: { role: "BUYER" } }),
  ]);

  return {
    auctions: {
      pendingApproval,
      scheduledAuctions,
      activeAuctions,
      rejectedAuctions,
      completedAuctions,
    },
    users: {
      sellers,
      buyers,
    },
  };
}

export async function getRefundPayments() {
  const payments = await prisma.payment.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      item: { select: { id: true, title: true } },
      auction: { select: { id: true, title: true } },
      buyer: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
      seller: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    },
  });

  return payments.map((payment) => ({
    ...payment,
    refundable:
      payment.status === "COMPLETED" &&
      payment.deliveryStatus === "AWAITING_SHIPMENT",
  }));
}
