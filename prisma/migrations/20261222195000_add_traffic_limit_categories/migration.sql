-- CreateTable
CREATE TABLE "traffic_limit_categories" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(50) NOT NULL,
    "description" VARCHAR(255),
    "is_auto_assign_enabled" BOOLEAN NOT NULL DEFAULT false,
    "default_traffic_limit_bytes" BIGINT NOT NULL DEFAULT 0,
    "default_traffic_limit_strategy" TEXT NOT NULL DEFAULT 'NO_RESET',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "traffic_limit_categories_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "user_traffic_limits" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" BIGINT NOT NULL,
    "category_uuid" UUID NOT NULL,
    "traffic_limit_bytes" BIGINT NOT NULL DEFAULT 0,
    "used_traffic_bytes" BIGINT NOT NULL DEFAULT 0,
    "lifetime_used_traffic_bytes" BIGINT NOT NULL DEFAULT 0,
    "traffic_limit_strategy" TEXT NOT NULL DEFAULT 'NO_RESET',
    "last_traffic_reset_at" TIMESTAMP(3),
    "last_triggered_threshold" INTEGER NOT NULL DEFAULT 0,
    "is_limited" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_traffic_limits_pkey" PRIMARY KEY ("uuid")
);

-- AlterTable
ALTER TABLE "nodes" ADD COLUMN     "traffic_limit_category_uuid" UUID;

-- AlterTable
ALTER TABLE "user_traffic" ADD COLUMN     "is_base_traffic_limited" BOOLEAN NOT NULL DEFAULT false;

-- Backfill
UPDATE "user_traffic" ut
SET "is_base_traffic_limited" = true
FROM "users" u
WHERE ut."id" = u."id"
  AND u."traffic_limit_bytes" > 0
  AND ut."used_traffic_bytes" >= u."traffic_limit_bytes";

-- CreateIndex
CREATE UNIQUE INDEX "traffic_limit_categories_name_key" ON "traffic_limit_categories"("name");

-- CreateIndex
CREATE INDEX "traffic_limit_categories_is_auto_assign_enabled_idx" ON "traffic_limit_categories"("is_auto_assign_enabled");

-- CreateIndex
CREATE INDEX "user_traffic_limits_user_id_idx" ON "user_traffic_limits"("user_id");

-- CreateIndex
CREATE INDEX "user_traffic_limits_category_uuid_idx" ON "user_traffic_limits"("category_uuid");

-- CreateIndex
CREATE INDEX "user_traffic_limits_category_uuid_is_limited_idx" ON "user_traffic_limits"("category_uuid", "is_limited");

-- CreateIndex
CREATE INDEX "user_traffic_limits_traffic_limit_strategy_is_limited_idx" ON "user_traffic_limits"("traffic_limit_strategy", "is_limited");

-- CreateIndex
CREATE UNIQUE INDEX "user_traffic_limits_user_id_category_uuid_key" ON "user_traffic_limits"("user_id", "category_uuid");

-- CreateIndex
CREATE INDEX "nodes_traffic_limit_category_uuid_idx" ON "nodes"("traffic_limit_category_uuid");

-- AddForeignKey
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_traffic_limit_category_uuid_fkey" FOREIGN KEY ("traffic_limit_category_uuid") REFERENCES "traffic_limit_categories"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_traffic_limits" ADD CONSTRAINT "user_traffic_limits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_traffic_limits" ADD CONSTRAINT "user_traffic_limits_category_uuid_fkey" FOREIGN KEY ("category_uuid") REFERENCES "traffic_limit_categories"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "traffic_limit_category_tag_rules" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "category_uuid" UUID NOT NULL,
    "tag" VARCHAR(16) NOT NULL,
    "traffic_limit_bytes" BIGINT NOT NULL DEFAULT 0,
    "traffic_limit_strategy" TEXT NOT NULL DEFAULT 'NO_RESET',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "traffic_limit_category_tag_rules_pkey" PRIMARY KEY ("uuid")
);

-- CreateIndex
CREATE UNIQUE INDEX "traffic_limit_category_tag_rules_category_uuid_tag_key" ON "traffic_limit_category_tag_rules"("category_uuid", "tag");

-- CreateIndex
CREATE INDEX "traffic_limit_category_tag_rules_tag_idx" ON "traffic_limit_category_tag_rules"("tag");

-- CreateIndex
CREATE INDEX "traffic_limit_category_tag_rules_category_uuid_idx" ON "traffic_limit_category_tag_rules"("category_uuid");

-- AddForeignKey
ALTER TABLE "traffic_limit_category_tag_rules" ADD CONSTRAINT "traffic_limit_category_tag_rules_category_uuid_fkey" FOREIGN KEY ("category_uuid") REFERENCES "traffic_limit_categories"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;
