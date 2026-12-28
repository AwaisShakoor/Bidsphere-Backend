-- Drop unused bid columns. view_count on items/auctions is unchanged.
ALTER TABLE "bids" DROP COLUMN IF EXISTS "outbid_notified";
ALTER TABLE "bids" DROP COLUMN IF EXISTS "ip_address";
