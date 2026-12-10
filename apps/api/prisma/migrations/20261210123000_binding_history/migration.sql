CREATE TABLE "pad_binding_history" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "pad_device_id" TEXT NOT NULL,
    "room_id" TEXT,
    "action" TEXT NOT NULL,
    "bound_at" TIMESTAMP(3),
    "unbound_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pad_binding_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ai_binding_history" (
    "id" TEXT NOT NULL,
    "hotel_owner_id" TEXT NOT NULL,
    "hotel_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "ai_instance_id" TEXT NOT NULL,
    "room_id" TEXT,
    "action" TEXT NOT NULL,
    "bound_at" TIMESTAMP(3),
    "unbound_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_binding_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pad_binding_history_hotel_id_room_id_created_at_idx" ON "pad_binding_history"("hotel_id", "room_id", "created_at");
CREATE INDEX "pad_binding_history_pad_device_id_created_at_idx" ON "pad_binding_history"("pad_device_id", "created_at");
CREATE INDEX "ai_binding_history_hotel_id_room_id_created_at_idx" ON "ai_binding_history"("hotel_id", "room_id", "created_at");
CREATE INDEX "ai_binding_history_ai_instance_id_created_at_idx" ON "ai_binding_history"("ai_instance_id", "created_at");

ALTER TABLE "pad_binding_history" ADD CONSTRAINT "pad_binding_history_pad_device_id_fkey" FOREIGN KEY ("pad_device_id") REFERENCES "pad_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_binding_history" ADD CONSTRAINT "ai_binding_history_ai_instance_id_fkey" FOREIGN KEY ("ai_instance_id") REFERENCES "ai_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
