-- AlterTable
ALTER TABLE "user_traffic" ADD COLUMN     "base_lifetime_used_traffic_bytes" BIGINT NOT NULL DEFAULT 0;

-- Backfill
UPDATE "user_traffic" ut
SET "base_lifetime_used_traffic_bytes" = GREATEST(
    0,
    ut."lifetime_used_traffic_bytes" - COALESCE(
        (
            SELECT SUM(utl."lifetime_used_traffic_bytes")
            FROM "user_traffic_limits" utl
            WHERE utl."user_id" = ut."id"
        ),
        0
    )
)::BIGINT;
