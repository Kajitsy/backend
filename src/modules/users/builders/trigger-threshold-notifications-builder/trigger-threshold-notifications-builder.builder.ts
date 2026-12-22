import { Prisma } from '@prisma/client';

export class TriggerThresholdNotificationsBuilder {
    public query: Prisma.Sql;

    constructor(private readonly percentages: number[]) {
        this.query = this.getQuery(this.percentages);
        return this;
    }

    public getQuery(percentages: number[]): Prisma.Sql {
        if (percentages.length === 0) {
            return Prisma.sql`SELECT NULL::bigint AS "id" WHERE FALSE`;
        }

        const pctValues = Prisma.join(percentages.map((p) => Prisma.sql`(${p})`));

        return Prisma.sql`
      WITH thresholds(pct) AS (VALUES ${pctValues}),
      base_candidates AS (
        SELECT
          u."id",
          MIN(u."created_at") AS created_at_for_order,
          MAX(t.pct)          AS new_threshold
        FROM "users" u
        INNER JOIN "user_traffic" ut
          ON ut."id" = u."id"
        INNER JOIN thresholds t
          ON u."status" = 'ACTIVE'
         AND u."traffic_limit_bytes" > 0
         AND ut."used_traffic_bytes" >= (u."traffic_limit_bytes" * t.pct / 100)
         AND u."last_triggered_threshold" < t.pct
        GROUP BY u."id"
        ORDER BY created_at_for_order
        LIMIT 5000
      ),
      updated_base AS (
        UPDATE "users" AS u
        SET "last_triggered_threshold" = c.new_threshold,
            "updated_at"               = NOW()
        FROM base_candidates c
        WHERE u."id" = c."id"
        RETURNING u."id" AS "id"
      ),
      limit_candidates AS (
        SELECT
          utl."uuid",
          utl."user_id"         AS "id",
          MIN(utl."created_at") AS created_at_for_order,
          MAX(t.pct)            AS new_threshold
        FROM "user_traffic_limits" utl
        INNER JOIN "users" u
          ON u."id" = utl."user_id"
        INNER JOIN thresholds t
          ON u."status" = 'ACTIVE'
         AND utl."traffic_limit_bytes" > 0
         AND utl."used_traffic_bytes" >= (utl."traffic_limit_bytes" * t.pct / 100)
         AND utl."last_triggered_threshold" < t.pct
        GROUP BY utl."uuid", utl."user_id"
        ORDER BY created_at_for_order
        LIMIT GREATEST(0, 5000 - (SELECT COUNT(*) FROM base_candidates))
      ),
      updated_limits AS (
        UPDATE "user_traffic_limits" AS utl
        SET "last_triggered_threshold" = c.new_threshold,
            "updated_at"               = NOW()
        FROM limit_candidates c
        WHERE utl."uuid" = c."uuid"
        RETURNING utl."user_id" AS "id"
      )
      SELECT DISTINCT "id" AS "id"
      FROM (
        SELECT "id" FROM updated_base
        UNION ALL
        SELECT "id" FROM updated_limits
      ) combined
      LIMIT 5000;
    `;
    }
}
