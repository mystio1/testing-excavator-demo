-- Site printed on bills that have no machine rows (transport trips, bills made from a quotation).
ALTER TABLE "Bill" ADD COLUMN "siteName" TEXT;
