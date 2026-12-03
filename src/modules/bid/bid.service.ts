import { prisma } from "../../config/db";
import { syncAuctionStatuses } from "../auction/auction.jobs.service";
import { getIO, emitNotificationNew } from "../realtime/realtime.server";
import { BidErrors } from "./bid.errors";
import { CreateBidDto } from "./create-bid.dto";

export async function createBid(
  itemId: string,
  bidderId: string,
  data: CreateBidDto,
) {
  await syncAuctionStatuses();

  const amount = Number(data.amount);
  if (isNaN(amount) || amount <= 0) {
    throw new Error(BidErrors.INVALID_AMOUNT);
  }

  const { bid, outbidNotification, newBidNotification } =
    await prisma.$transaction(async (tx) => {
      //lock this item row so two bids at once cannot both win
      await tx.$executeRaw`
    SELECT id FROM items WHERE id = ${itemId}::uuid FOR UPDATE`;

      const item = await tx.item.findUnique({
        where: { id: itemId },
        include: {
          auction: true,
        },
      });

      if (!item) {
        throw new Error(BidErrors.ITEM_NOT_FOUND);
      }
      if (item.sellerId === bidderId) {
        throw new Error(BidErrors.CANNOT_BID_OWN_ITEM);
      }

      const now = new Date();
      const auction = item.auction;

      if (auction.status === "SCHEDULED" || now < auction.startTime) {
        throw new Error(BidErrors.AUCTION_NOT_STARTED);
      }
      if (now >= auction.endTime || auction.status === "ENDED") {
        throw new Error(BidErrors.AUCTION_ENDED);
      }
      if (auction.status !== "LIVE") {
        throw new Error(BidErrors.AUCTION_NOT_LIVE);
      }

      const startingPrice = Number(item.startingPrice);
      const currentBid =
        item.currentBid === null ? null : Number(item.currentBid);

      if (currentBid === null) {
        if (amount < startingPrice) {
          throw new Error(BidErrors.BID_BELOW_START);
        }
      } else if (amount <= currentBid) {
        throw new Error(BidErrors.BID_TOO_LOW);
      }

      const currentHighBid = await tx.bid.findFirst({
        where: { itemId, status: "ACTIVE", hiddenFromItem: false },
        select: { bidderId: true },
      });

      if (currentHighBid?.bidderId === bidderId) {
        throw new Error(BidErrors.ALREADY_HIGH_BIDDER);
      }

      await tx.bid.updateMany({
        where: { itemId, status: "ACTIVE", hiddenFromItem: false },
        data: { status: "OUTBID" },
      });

      const bid = await tx.bid.create({
        data: {
          itemId,
          bidderId,
          amount,
          status: "ACTIVE",
        },
      });

      await tx.item.update({
        where: { id: itemId },
        data: { currentBid: amount },
      });

      let outbidNotification = null;

      if (currentHighBid) {
        outbidNotification = await tx.notification.create({
          data: {
            userId: currentHighBid.bidderId,
            type: "OUTBID",
            title: "You've been outbid",
            message: `Someone bid higher than you on "${item.title}".`,
            auctionId: item.auctionId,
            itemId: item.id,
            isRead: false,
          },
        });
      }

      const newBidNotification = await tx.notification.create({
        data: {
          userId: item.sellerId,
          type: "NEW_BID",
          title: "New bid",
          message: `New bid of $${amount} on "${item.title}".`,
          auctionId: item.auctionId,
          itemId: item.id,
          isRead: false,
        },
      });

      return { bid, outbidNotification, newBidNotification };
    });

  getIO().to(`item:${itemId}`).emit("bid:updated", {
    itemId,
    currentBid: amount,
    bidId: bid.id,
  });

  if (outbidNotification) {
    emitNotificationNew(outbidNotification.userId, outbidNotification);
  }
  if (newBidNotification) {
    emitNotificationNew(newBidNotification.userId, newBidNotification);
  }
  return bid;
}

export async function getItemBids(itemId: string) {
  await syncAuctionStatuses();

  const item = await prisma.item.findUnique({
    where: { id: itemId },
  });

  if (!item) {
    throw new Error(BidErrors.ITEM_NOT_FOUND);
  }
  return prisma.bid.findMany({
    where: { itemId, hiddenFromItem: false },
    orderBy: { placedAt: "desc" },
    select: {
      id: true,
      amount: true,
      status: true,
      placedAt: true,
      bidder: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
        },
      },
    },
  });
}

export async function getMyBids(bidderId: string) {
  await syncAuctionStatuses();

  return prisma.bid.findMany({
    where: { bidderId },
    orderBy: { placedAt: "desc" },
    select: {
      id: true,
      amount: true,
      status: true,
      placedAt: true,
      item: {
        select: {
          id: true,
          winnerId: true,
          title: true,
          currentBid: true,
          startingPrice: true,
          auction: {
            select: {
              id: true,
              title: true,
              status: true,
              startTime: true,
              endTime: true,
            },
          },
        },
      },
    },
  });
}
