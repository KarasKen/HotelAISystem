-- Owner-set public hotel ID for subordinate login.
ALTER TABLE "hotels" ADD COLUMN "public_hotel_id" TEXT;

CREATE UNIQUE INDEX "hotels_public_hotel_id_key" ON "hotels"("public_hotel_id");
