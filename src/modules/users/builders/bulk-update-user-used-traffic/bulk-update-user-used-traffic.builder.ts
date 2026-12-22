import { Prisma } from '@prisma/client';

export class BulkUpdateUserUsedTrafficBuilder {
    public query: Prisma.Sql;

    constructor(list: { u: string; b: string; n: string }[]) {
        this.query = this.getQuery(list);
        return this;
    }

    public static buildAutoAssignProvisionQuery(
        list: { u: string; b: string; n: string }[],
    ): Prisma.Sql {
        if (list.length === 0) {
            return Prisma.sql`SELECT 1 WHERE FALSE`;
        }

        const seen = new Set<string>();
        const uniquePairs: { u: string; n: string }[] = [];
        for (const item of list) {
            const key = `${item.u}:${item.n}`;
            if (!seen.has(key)) {
                seen.add(key);
                uniquePairs.push({ u: item.u, n: item.n });
            }
        }

        const values = Prisma.join(
            uniquePairs.map((h) => Prisma.sql`(${h.u}::bigint, ${h.n}::uuid)`),
        );

        return Prisma.sql`
        INSERT INTO "user_traffic_limits" (
            "user_id",
            "category_uuid",
            "traffic_limit_bytes",
            "traffic_limit_strategy"
        )
        SELECT DISTINCT ON (d."id", c."uuid")
            d."id",
            c."uuid",
            COALESCE(r."traffic_limit_bytes", c."default_traffic_limit_bytes"),
            COALESCE(r."traffic_limit_strategy", c."default_traffic_limit_strategy")
        FROM (VALUES ${values}) AS d("id", "node_uuid")
        INNER JOIN "users" u
            ON u."id" = d."id"
        INNER JOIN "nodes" n
            ON n."uuid" = d."node_uuid"
        INNER JOIN "traffic_limit_categories" c
            ON c."uuid" = n."traffic_limit_category_uuid"
        LEFT JOIN "traffic_limit_category_tag_rules" r
            ON r."category_uuid" = c."uuid"
           AND r."tag" = u."tag"
        WHERE (r."uuid" IS NOT NULL OR c."is_auto_assign_enabled" = true)
          AND NOT EXISTS (
              SELECT 1
              FROM "user_traffic_limits" utl
              WHERE utl."user_id" = d."id"
                AND utl."category_uuid" = c."uuid"
          )
        ORDER BY d."id", c."uuid"
        ON CONFLICT ("user_id", "category_uuid") DO NOTHING;
        `;
    }

    public getQuery(list: { u: string; b: string; n: string }[]): Prisma.Sql {
        if (list.length === 0) {
            return Prisma.sql`SELECT NULL::bigint AS "id" WHERE FALSE`;
        }

        const values = Prisma.join(
            list.map(
                (h, idx) => Prisma.sql`(${idx}::int, ${h.b}::bigint, ${h.u}::bigint, ${h.n}::uuid)`,
            ),
        );

        return Prisma.sql`
        WITH raw_data("ord", "inc_used", "id", "last_connected_node_uuid") AS (
          VALUES ${values}
        ),
        classified AS (
          SELECT
            d."ord",
            d."id",
            d."inc_used",
            d."last_connected_node_uuid",
            utl."uuid" AS "utl_uuid"
          FROM raw_data d
          LEFT JOIN "nodes" n
            ON n."uuid" = d."last_connected_node_uuid"
          LEFT JOIN "user_traffic_limits" utl
            ON utl."user_id" = d."id"
           AND utl."category_uuid" = n."traffic_limit_category_uuid"
        ),
        user_agg AS (
          SELECT
            c."id",
            SUM(CASE WHEN c."utl_uuid" IS NULL THEN c."inc_used" ELSE 0 END)::bigint AS "base_inc_used",
            SUM(c."inc_used")::bigint AS "total_inc_used",
            (ARRAY_AGG(c."last_connected_node_uuid" ORDER BY c."ord" DESC))[1] AS "latest_node_uuid"
          FROM classified c
          GROUP BY c."id"
        ),
        locked_ut AS (
          SELECT u."id"
          FROM user_agg a
          JOIN "user_traffic" u ON u."id" = a."id"
          ORDER BY u."id"
          FOR UPDATE OF u
        ),
        updated_users AS (
          UPDATE "user_traffic" AS u
          SET
            "used_traffic_bytes"               = u."used_traffic_bytes" + a."base_inc_used",
            "lifetime_used_traffic_bytes"      = u."lifetime_used_traffic_bytes" + a."total_inc_used",
            "base_lifetime_used_traffic_bytes" = u."base_lifetime_used_traffic_bytes" + a."base_inc_used",
            "online_at"                        = NOW(),
            "first_connected_at"               = COALESCE(u."first_connected_at", NOW()),
            "last_connected_node_uuid"         = a."latest_node_uuid"
          FROM user_agg a
          JOIN locked_ut l ON l."id" = a."id"
          WHERE u."id" = a."id"
          RETURNING
            u."id",
            (u."first_connected_at" = u."online_at") AS "isFirstConnection"
        ),
        utl_agg AS (
          SELECT
            c."utl_uuid",
            SUM(c."inc_used")::bigint AS "inc_used"
          FROM classified c
          WHERE c."utl_uuid" IS NOT NULL
          GROUP BY c."utl_uuid"
        ),
        locked_utl AS (
          SELECT utl."uuid"
          FROM utl_agg a
          JOIN "user_traffic_limits" utl ON utl."uuid" = a."utl_uuid"
          ORDER BY utl."uuid"
          FOR UPDATE OF utl
        ),
        updated_utl AS (
          UPDATE "user_traffic_limits" AS utl
          SET
            "used_traffic_bytes"          = utl."used_traffic_bytes" + a."inc_used",
            "lifetime_used_traffic_bytes" = utl."lifetime_used_traffic_bytes" + a."inc_used",
            "updated_at"                  = NOW()
          FROM utl_agg a
          JOIN locked_utl l ON l."uuid" = a."utl_uuid"
          WHERE utl."uuid" = a."utl_uuid"
          RETURNING utl."uuid"
        )
        SELECT "id" AS "id"
        FROM updated_users
        WHERE "isFirstConnection";
        `;
    }
}
