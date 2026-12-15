import { prisma } from "../../config/db";
import { sendAuctionWonEmail, sendNoSaleEmail } from "../../utils/mail";
import { emitNotificationNew, getIO } from "../realtime/realtime.server";

function emitAuctionStatus(
  auctionId: string,
  status: "LIVE" | "ENDED" | "NO_SALE",
) {
  const payload = { auctionId, status };
  const io = getIO();
  io.to(`auction:${auctionId}`).emit("auction:status", payload);
  io.to("auctions:public").emit("auction:status", payload);
}

export async function activateScheduledAuctions() {
  const now = new Date();
  const toActivate = await prisma.auction.findMany({
    where: {
      status: "SCHEDULED",
      startTime: { lte: now },
    },
    select: { id: true },
  });

  if (toActivate.length === 0) return;

  await prisma.auction.updateMany({
    where: {
      id: { in: toActivate.map((auction) => auction.id) },
    },
    data: { status: "LIVE" },
  });

  for (const auction of toActivate) {
    emitAuctionStatus(auction.id, "LIVE");
  }
}

export async function closeEndedAuctions() {
  const now = new Date();

  const auctions = await prisma.auction.findMany({
    where: {
      endTime: { lte: now },
      OR: [
        { status: "LIVE" },
        {
          status: "ENDED",
          items: { some: { bids: { some: { status: "ACTIVE" } } } },
        },
      ],
    },
    select: {
      id: true,
      items: {
        select: {
          id: true,
          title: true,
          sellerId: true,
          reservePrice: true,
          payment: { select: { id: true, status: true } },
          bids: {
            where: { status: "ACTIVE", hiddenFromItem: false },
            orderBy: { amount: "desc" },
            select: { id: true, bidderId: true, amount: true },
          },
        },
      },
    },
  });

  for (const auction of auctions) {
    let finalStatus: "ENDED" | "NO_SALE" | null = null;
    const pendingNotifications: Array<{
      id: string;
      userId: string;
      type: string;
      title: string;
      message: string;
      isRead: boolean;
      auctionId: string | null;
      itemId: string | null;
      createdAt: Date;
    }> = [];

    const wonEmails: Array<{
      userId: string;
      itemTitle: string;
      itemId: string;
    }> = [];
    const noSaleEmail: Array<{
      userId: string;
      itemTitle: string;
      auctionId: string;
    }> = [];

    try {
      await prisma.$transaction(async (tx) => {
        let soldAny = false;

        for (const item of auction.items) {
          const highBid = item.bids[0];
          const amount = highBid ? Number(highBid.amount) : null;
          const reserve =
            item.reservePrice === null ? null : Number(item.reservePrice);
          const meetsReserve =
            amount !== null && (reserve === null || amount >= reserve);

          if (highBid && meetsReserve) {
            soldAny = true;
            await tx.item.update({
              where: { id: item.id },
              data: { winnerId: highBid.bidderId },
            });
            await tx.bid.update({
              where: { id: highBid.id },
              data: { status: "WON" },
            });
            await tx.bid.updateMany({
              where: { itemId: item.id, id: { not: highBid.id } },
              data: { status: "LOST" },
            });

            const feePercent = Number(process.env.PLATFORM_FEE_PERCENT) || 5;
            const platformFee = Number(
              (((amount as number) * feePercent) / 100).toFixed(2),
            );
            const sellerPayout = Number(
              ((amount as number) - platformFee).toFixed(2),
            );
            const paymentDeadline = new Date(Date.now() + 48 * 60 * 60 * 1000);

            // itemId is unique on Payment — never create a second row.
            if (!item.payment) {
              await tx.payment.create({
                data: {
                  auctionId: auction.id,
                  itemId: item.id,
                  buyerId: highBid.bidderId,
                  sellerId: item.sellerId,
                  amount: amount as number,
                  platformFee,
                  sellerPayout,
                  stripePaymentIntentId: `pending_${item.id}`,
                  status: "PENDING",
                  paymentDeadline,
                },
              });
            } else if (
              item.payment.status === "FAILED" ||
              item.payment.status === "PENDING"
            ) {
              await tx.payment.update({
                where: { id: item.payment.id },
                data: {
                  auctionId: auction.id,
                  buyerId: highBid.bidderId,
                  sellerId: item.sellerId,
                  amount: amount as number,
                  platformFee,
                  sellerPayout,
                  stripePaymentIntentId: `pending_${item.id}`,
                  status: "PENDING",
                  paymentDeadline,
                  paidAt: null,
                  runnerUpNotified: false,
                  deliveryStatus: null,
                  shippedAt: null,
                  deliveredAt: null,
                  trackingNote: null,
                  stripeTransferId: null,
                  refundAmount: null,
                  refundReason: null,
                  refundedAt: null,
                  refundRequestedAt: null,
                  refundRequestReason: null,
                },
              });
            }

            const wonNotification = await tx.notification.create({
              data: {
                userId: highBid.bidderId,
                type: "AUCTION_WON",
                title: "You won!",
                message: `You won "${item.title}". Please pay within 48 hours.`,
                auctionId: auction.id,
                itemId: item.id,
                isRead: false,
              },
            });
            pendingNotifications.push(wonNotification);

            wonEmails.push({
              userId: highBid.bidderId,
              itemTitle: item.title,
              itemId: item.id,
            });

            const loserIds = [
              ...new Set(
                item.bids
                  .filter((b) => b.bidderId !== highBid.bidderId)
                  .map((b) => b.bidderId),
              ),
            ];
            for (const loserId of loserIds) {
              const lostNotification = await tx.notification.create({
                data: {
                  userId: loserId,
                  type: "AUCTION_LOST",
                  title: "Auction ended",
                  message: `You didn't win "${item.title}".`,
                  auctionId: auction.id,
                  itemId: item.id,
                  isRead: false,
                },
              });
              pendingNotifications.push(lostNotification);
            }
            const soldNotification = await tx.notification.create({
              data: {
                userId: item.sellerId,
                type: "AUCTION_SOLD",
                title: "Item sold",
                message: `"${item.title}" sold. Waiting for buyer payment.`,
                auctionId: auction.id,
                itemId: item.id,
                isRead: false,
              },
            });
            pendingNotifications.push(soldNotification);
          } else {
            await tx.bid.updateMany({
              where: { itemId: item.id },
              data: { status: "LOST" },
            });

            // No sale / reserve not met — every bidder is a loser (incl. high bidder)
            const noSaleLoserIds = [
              ...new Set(item.bids.map((b) => b.bidderId)),
            ];
            for (const loserId of noSaleLoserIds) {
              const lostNotification = await tx.notification.create({
                data: {
                  userId: loserId,
                  type: "AUCTION_LOST",
                  title: "Auction ended",
                  message: `You didn't win "${item.title}".`,
                  auctionId: auction.id,
                  itemId: item.id,
                  isRead: false,
                },
              });
              pendingNotifications.push(lostNotification);
            }

            const noSaleNotification = await tx.notification.create({
              data: {
                userId: item.sellerId,
                type: "NO_SALE",
                title: "No sale",
                message: `"${item.title}" ended with no valid sale.`,
                auctionId: auction.id,
                itemId: item.id,
                isRead: false,
              },
            });
            pendingNotifications.push(noSaleNotification);
            noSaleEmail.push({
              userId: item.sellerId,
              itemTitle: item.title,
              auctionId: auction.id,
            });
          }
        }
        finalStatus = soldAny ? "ENDED" : "NO_SALE";
        await tx.auction.update({
          where: { id: auction.id },
          data: { status: finalStatus },
        });
      });
    } catch (error) {
      console.error(`closeEndedAuctions failed for ${auction.id}:`, error);
      continue;
    }

    if (finalStatus) {
      emitAuctionStatus(auction.id, finalStatus);
    }

    for (const notification of pendingNotifications) {
      emitNotificationNew(notification.userId, notification);
    }
    for (const notification of pendingNotifications) {
      emitNotificationNew(notification.userId, notification);
    }

    //won emails sent here
    for (const mail of wonEmails) {
      const user = await prisma.user.findUnique({
        where: { id: mail.userId },
        select: { firstName: true, email: true },
      });
      if (user) {
        try {
          await sendAuctionWonEmail(
            user.email,
            user.firstName,
            mail.itemTitle,
            mail.itemId,
          );
        } catch (error) {
          console.error("Auction won email failed:", error);
        }
      }
    }
    //no sale emails sent here
    for (const mail of noSaleEmail) {
      const user = await prisma.user.findUnique({
        where: { id: mail.userId },
        select: { firstName: true, email: true },
      });
      if (user) {
        try {
          await sendNoSaleEmail(
            user.email,
            user.firstName,
            mail.itemTitle,
            mail.auctionId,
          );
        } catch (error) {
          console.error("No sale email failed:", error);
        }
      }
    }
  }
}

const AUCTION_ENDING_SOON_MINUTES = 30;

export async function notifyAuctionsEndingSoon() {
  const now = new Date();
  const within = new Date(
    now.getTime() + AUCTION_ENDING_SOON_MINUTES * 60 * 1000,
  );

  const auctions = await prisma.auction.findMany({
    where: {
      status: "LIVE",
      endTime: { gt: now, lte: within },
    },
    select: {
      id: true,
      title: true,
      sellerId: true,
      items: {
        select: {
          bids: { select: { bidderId: true } },
        },
      },
    },
  });

  for (const auction of auctions) {
    const userIds = [
      ...new Set([
        auction.sellerId,
        ...auction.items.flatMap((item) =>
          item.bids.map((bid) => bid.bidderId),
        ),
      ]),
    ];
    for (const userId of userIds) {
      const alreadySent = await prisma.notification.findFirst({
        where: {
          userId,
          auctionId: auction.id,
          type: "AUCTION_ENDING_SOON",
        },
        select: { id: true },
      });
      if (alreadySent) continue;
      const endingSoonNotification = await prisma.notification.create({
        data: {
          userId,
          type: "AUCTION_ENDING_SOON",
          title: "Auction ending soon",
          message: `"${auction.title}" ends in less than 30 minutes.`,
          auctionId: auction.id,
          isRead: false,
        },
      });
      emitNotificationNew(
        endingSoonNotification.userId,
        endingSoonNotification,
      );
    }
  }
}

/** Flip SCHEDULED → LIVE when start time hits, then LIVE → ENDED when end time hits. */
export async function syncAuctionStatuses() {
  await activateScheduledAuctions();
  await notifyAuctionsEndingSoon();
  await closeEndedAuctions();
}
