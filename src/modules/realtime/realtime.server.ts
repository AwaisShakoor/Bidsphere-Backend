import { Server as HttpServer } from "http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { corsOrigins } from "../../config/cors";

let io: Server | null = null;

function getAccessTokenFromSocket(cookieHeader?: string) {
  if (!cookieHeader) return null;
  const part = cookieHeader
    .split("; ")
    .find((part) => part.trim().startsWith("accessToken="));
  if (!part) return null;
  return decodeURIComponent(part.slice("accessToken=".length));
}

export function initRealtimeServer(httpServer: HttpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      credentials: true,
    },
  });

  io.use((socket, next) => {
    try {
      const token = getAccessTokenFromSocket(socket.handshake.headers.cookie);
      const secret = process.env.JWT_SECRET;

      if (token && secret) {
        const payload = jwt.verify(token, secret) as {
          userId: string;
          role: string;
        };
        socket.data.user = {
          userId: payload.userId,
          role: payload.role,
        };
        next();
      } else {
        next();
      }
    } catch (error) {
      next(new Error("Unauthorized: Invalid token"));
    }
  });

  io.on("connection", (socket) => {
    console.log(`User connected: ${socket.id}`);

    // Listing pages need status for auctions they haven't joined yet
    // (e.g. SCHEDULED → LIVE). Per-auction rooms alone only cover already-visible LIVE items.
    socket.join("auctions:public");

    const userId = socket.data.user?.userId as string | undefined;
    if (userId) {
      const room = `user:${userId}`;
      socket.join(room);
      console.log(`${socket.id} joined room ${room}`);
    }

    // Join a room
    socket.on("join", async (data: { itemId?: string; auctionId?: string }) => {
      if (data?.itemId) {
        const room = `item:${data.itemId}`;
        await socket.join(room);
        console.log(`${socket.id} joined room ${room}`);
        await emitItemWatching(data.itemId);
      }
      if (data?.auctionId) {
        const room = `auction:${data.auctionId}`;
        socket.join(room);
        console.log(`${socket.id} joined room ${room}`);
      }
    });

    // Leave a room
    socket.on(
      "leave",
      async (data: { itemId?: string; auctionId?: string }) => {
        if (data?.itemId) {
          const room = `item:${data.itemId}`;
          await socket.leave(room);
          console.log(`${socket.id} left room ${room}`);
          await emitItemWatching(data.itemId);
        }
        if (data?.auctionId) {
          const room = `auction:${data.auctionId}`;
          socket.leave(room);
          console.log(`${socket.id} left room ${room}`);
        }
      },
    );

    socket.on("disconnecting", () => {
      socket.data.watchingItemIds = [...socket.rooms]
        .filter((room) => room.startsWith("item:"))
        .map((room) => room.slice("item:".length));
    });

    socket.on("disconnect", () => {
      console.log(`User disconnected: ${socket.id}`);
      const itemIds =
        (socket.data.watchingItemIds as string[] | undefined) ?? [];
      for (const itemId of itemIds) {
        void emitItemWatching(itemId);
      }
    });
  });

  console.log("socket.IO ready");

  return io;
}

export function getIO() {
  if (!io) {
    throw new Error("Socket.IO not initialized");
  }
  return io;
}

export function emitNotificationNew(
  userId: string,
  notification: {
    id: string;
    type: string;
    title: string;
    message: string;
    isRead: boolean;
    createdAt: Date | string;
    auctionId?: string | null;
    itemId?: string | null;
  },
) {
  getIO().to(`user:${userId}`).emit("notification:new", {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    isRead: notification.isRead,
    createdAt: notification.createdAt,
    auctionId: notification.auctionId,
    itemId: notification.itemId,
  });
}

export function emitItemViewCount(itemId: string, viewCount: number) {
  getIO().to(`item:${itemId}`).emit("item:viewCount", {
    itemId,
    viewCount,
  });
}

export async function getItemWatchingCount(itemId: string) {
  if (!io) return 0;

  const sockets = await io.in(`item:${itemId}`).fetchSockets();
  const viewers = new Set<string>();

  for (const socket of sockets) {
    const userId = socket.data.user?.userId as string | undefined;
    viewers.add(userId ? `user:${userId}` : `socket:${socket.id}`);
  }

  return viewers.size;
}

export async function emitItemWatching(itemId: string) {
  const watching = await getItemWatchingCount(itemId);
  getIO()
    .to(`item:${itemId}`)
    .to("auctions:public")
    .emit("item:watching", {
      itemId,
      watching,
    });
}
