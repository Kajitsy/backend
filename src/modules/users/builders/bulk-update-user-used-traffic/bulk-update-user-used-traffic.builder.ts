import { Prisma } from '@prisma/client';

export class BulkUpdateUserUsedTrafficBuilder {
    public query: Prisma.Sql;

    constructor(list: { u: string; b: string; n: string }[]) {
        this.query = this.getQuery(list);
        return this;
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
            "used_traffic_bytes"          = u."used_traffic_bytes" + a."base_inc_used",
            "lifetime_used_traffic_bytes" = u."lifetime_used_traffic_bytes" + a."total_inc_used",
            "online_at"                   = NOW(),
            "first_connected_at"          = COALESCE(u."first_connected_at", NOW()),
            "last_connected_node_uuid"    = a."latest_node_uuid"
          FROM user_agg a
          JOIN locked_ut l ON l."id" = a."id"
          WHERE u."id" = a."id"
          RETURNING
            u."id",
            (u."first_connected_at" = u."online_at") AS "isFirstConnection"
        )
        SELECT "id" AS "id"
        FROM updated_users
        WHERE "isFirstConnection";
        `;
    }
}
