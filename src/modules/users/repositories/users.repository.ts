import type {
    IGetUserAccessibleNodes,
    IGetUserAccessibleNodesResponse,
    IUpdateUserDto,
    IUserOnlineStats,
    IUserStats,
    IUserTrafficLimitInput,
} from '../interfaces';
import type { TResetPeriods, TUsersStatus } from '@contract/constants';
import type { ExpressionBuilder, SelectExpression } from 'kysely';
import type { DB } from 'prisma/generated/types';

import { USERS_STATUS } from '@contract/constants';
import { Transactional, TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import dayjs from 'dayjs';
import { sql } from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/postgres';

import { Injectable, Logger } from '@nestjs/common';

import { TxKyselyService } from '@common/database/tx-kysely.service';
import { getKyselyUuid, paginateQuery } from '@common/helpers/kysely';
import { formatExecutionTime, getTime } from '@common/utils/get-elapsed-time';

import { ConfigProfileInboundEntity } from '@modules/config-profiles/entities';

import { BulkUpdateUserUsedTrafficBuilder } from '../builders';
import { TriggerThresholdNotificationsBuilder } from '../builders/trigger-threshold-notifications-builder';
import { GetUsersQueryDto, GetUsersStreamQueryDto } from '../dtos';
import {
    BaseUserEntity,
    UserForConfigEntity,
    UserEntity,
    UserWithResolvedInboundEntity,
} from '../entities';
import { UserTrafficEntity } from '../entities/user-traffic.entity';
import { UserConverter } from '../users.converter';
import { areAllUserLimitsExhausted } from '../utils';

export interface IUpdateExceededTrafficUsersResult {
    globallyLimitedUsers: { id: bigint }[];
    newlyLimitedCategories: { userId: bigint; vlessUuid: string; categoryUuid: string }[];
    newlyLimitedBaseUsers: { userId: bigint; vlessUuid: string; assignedCategoryUuids: string[] }[];
}

const EFFECTIVE_TRAFFIC_LIMIT_SQL = sql<number>`((CASE WHEN "users"."traffic_limit_bytes" > 0 THEN "users"."traffic_limit_bytes" ELSE 0 END) + COALESCE((SELECT SUM("traffic_limit_bytes") FROM "user_traffic_limits" WHERE "user_id" = "users"."id" AND "traffic_limit_bytes" > 0), 0))`;

const EFFECTIVE_USED_TRAFFIC_SQL = sql<number>`(
    CASE
        WHEN (${EFFECTIVE_TRAFFIC_LIMIT_SQL}) > 0 THEN
            (CASE WHEN "users"."traffic_limit_bytes" > 0 THEN "user_traffic"."used_traffic_bytes" ELSE 0 END)
            + COALESCE((SELECT SUM(utl."used_traffic_bytes") FROM "user_traffic_limits" utl WHERE utl."user_id" = "users"."id" AND utl."traffic_limit_bytes" > 0), 0)
        ELSE
            "user_traffic"."used_traffic_bytes"
            + COALESCE((SELECT SUM(utl."used_traffic_bytes") FROM "user_traffic_limits" utl WHERE utl."user_id" = "users"."id"), 0)
    END
)`;

const HAS_UNCOVERED_BASE_NODE_SQL = sql<boolean>`EXISTS (
    SELECT 1 FROM "nodes" n
    WHERE n."is_disabled" = false
      AND (
          n."traffic_limit_category_uuid" IS NULL
          OR NOT EXISTS (
              SELECT 1 FROM "user_traffic_limits" utl2
              WHERE utl2."user_id" = "users"."id"
                AND utl2."category_uuid" = n."traffic_limit_category_uuid"
          )
      )
)`;

const ALL_LIMITS_EXHAUSTED_SQL = sql<boolean>`(
    (
        NOT EXISTS (SELECT 1 FROM "user_traffic_limits" utl WHERE utl."user_id" = "users"."id")
        AND "users"."traffic_limit_bytes" > 0
        AND "user_traffic"."is_base_traffic_limited" = true
    )
    OR (
        EXISTS (SELECT 1 FROM "user_traffic_limits" utl WHERE utl."user_id" = "users"."id")
        AND NOT EXISTS (
            SELECT 1 FROM "user_traffic_limits" utl
            WHERE utl."user_id" = "users"."id" AND utl."is_limited" = false
        )
        AND (
            ("users"."traffic_limit_bytes" > 0 AND "user_traffic"."is_base_traffic_limited" = true)
            OR ("users"."traffic_limit_bytes" = 0 AND NOT (${HAS_UNCOVERED_BASE_NODE_SQL}))
        )
    )
)`;

const NOT_ALL_LIMITS_EXHAUSTED_SQL = sql<boolean>`NOT (${ALL_LIMITS_EXHAUSTED_SQL})`;

const USERS_FILTER_COLUMN_MAP = {
    id: sql.ref('users.id'),
    createdAt: sql.ref('users.created_at'),
    expireAt: sql.ref('users.expire_at'),
    lastTrafficResetAt: sql.ref('users.last_traffic_reset_at'),
    subRevokedAt: sql.ref('users.sub_revoked_at'),
    telegramId: sql.ref('users.telegram_id'),
    vlessUuid: sql.ref('users.vless_uuid'),
    trojanPassword: sql.ref('users.trojan_password'),
    externalSquadUuid: sql.ref('users.external_squad_uuid'),
    username: sql.ref('users.username'),
    status: sql.ref('users.status'),
    shortUuid: sql.ref('users.short_uuid'),
    description: sql.ref('users.description'),
    email: sql.ref('users.email'),
    tag: sql.ref('users.tag'),
    'userTraffic.onlineAt': sql.ref('user_traffic.online_at'),
    'userTraffic.firstConnectedAt': sql.ref('user_traffic.first_connected_at'),
    'userTraffic.lifetimeUsedTrafficBytes': sql.ref('user_traffic.lifetime_used_traffic_bytes'),
    'userTraffic.baseLifetimeUsedTrafficBytes': sql.ref(
        'user_traffic.base_lifetime_used_traffic_bytes',
    ),
    usedTrafficBytes: EFFECTIVE_USED_TRAFFIC_SQL,
    hwidDeviceLimit: sql.ref('users.hwid_device_limit'),
    trafficLimitBytes: EFFECTIVE_TRAFFIC_LIMIT_SQL,

    activeInternalSquads: null,
    nodeName: null,
} as const;

const NUMERIC_FILTER_IDS = new Set(['hwidDeviceLimit', 'trafficLimitBytes', 'usedTrafficBytes']);

type AllowedUsersFilterId = keyof typeof USERS_FILTER_COLUMN_MAP;

@Injectable()
export class UsersRepository {
    private readonly logger = new Logger(UsersRepository.name);

    constructor(
        private readonly prisma: TransactionHost<TransactionalAdapterPrisma>,
        private readonly qb: TxKyselyService,
        private readonly userConverter: UserConverter,
    ) {}

    public async create(
        entity: BaseUserEntity,
        internalSquadUuids: string[] = [],
        trafficLimits?: IUserTrafficLimitInput[],
    ): Promise<{
        id: bigint;
    }> {
        const model = this.userConverter.fromEntityToPrismaModel(entity);
        const result = await this.prisma.tx.users.create({
            select: {
                id: true,
            },
            data: {
                ...model,
                traffic: {
                    create: {
                        usedTrafficBytes: 0,
                        lifetimeUsedTrafficBytes: 0,
                        baseLifetimeUsedTrafficBytes: 0,
                    },
                },
                activeInternalSquads: {
                    create: internalSquadUuids.map((internalSquadUuid) => ({
                        internalSquadUuid,
                    })),
                },
                ...(trafficLimits && trafficLimits.length > 0
                    ? {
                          trafficLimits: {
                              createMany: {
                                  data: trafficLimits.map((limit) => ({
                                      categoryUuid: limit.categoryUuid,
                                      trafficLimitBytes: limit.trafficLimitBytes,
                                      trafficLimitStrategy: limit.trafficLimitStrategy,
                                  })),
                              },
                          },
                      }
                    : {}),
            },
        });

        return {
            id: result.id,
        };
    }

    @Transactional()
    public async bulkIncrementUsedTraffic(
        userUsageList: { u: string; b: string; n: string }[],
    ): Promise<{ id: bigint }[]> {
        if (userUsageList.length === 0) {
            return [];
        }

        const provisionQuery =
            BulkUpdateUserUsedTrafficBuilder.buildAutoAssignProvisionQuery(userUsageList);
        await this.prisma.tx.$executeRaw(provisionQuery);

        const { query } = new BulkUpdateUserUsedTrafficBuilder(userUsageList);
        const result = await this.prisma.tx.$queryRaw<{ id: bigint }[]>(query);

        return result;
    }

    public async triggerThresholdNotifications(percentages: number[]): Promise<{ id: bigint }[]> {
        const { query } = new TriggerThresholdNotificationsBuilder(percentages);
        return await this.prisma.tx.$queryRaw<{ id: bigint }[]>(query);
    }

    @Transactional()
    public async updateStatusAndTrafficAndResetAt(
        id: bigint,
        lastResetAt: Date,
        status?: TUsersStatus,
    ): Promise<void> {
        await this.prisma.tx.users.update({
            where: { id },
            data: {
                status,
                lastTrafficResetAt: lastResetAt,
                lastTriggeredThreshold: 0,
                traffic: {
                    update: {
                        usedTrafficBytes: 0n,
                        isBaseTrafficLimited: false,
                    },
                },
            },
        });

        await this.prisma.tx.userTrafficLimits.updateMany({
            where: { userId: id },
            data: {
                usedTrafficBytes: 0n,
                isLimited: false,
                lastTrafficResetAt: lastResetAt,
                lastTriggeredThreshold: 0,
            },
        });
    }

    @Transactional()
    public async resetSingleTrafficLimit(
        userId: bigint,
        categoryUuid: string | null,
        lastResetAt: Date,
    ): Promise<{
        user: UserEntity;
        wasGloballyLimited: boolean;
        wasLimitExhausted: boolean;
    } | null> {
        const existingUser = await this.findUniqueByCriteria(
            { id: userId },
            { activeInternalSquads: true },
        );

        if (!existingUser) {
            return null;
        }

        const wasGloballyLimited = existingUser.status === USERS_STATUS.LIMITED;
        let wasLimitExhausted = false;

        if (categoryUuid === null) {
            wasLimitExhausted = existingUser.userTraffic.isBaseTrafficLimited;

            await this.prisma.tx.users.update({
                where: { id: userId },
                data: {
                    lastTrafficResetAt: lastResetAt,
                    lastTriggeredThreshold: 0,
                    traffic: {
                        update: {
                            usedTrafficBytes: 0n,
                            isBaseTrafficLimited: false,
                        },
                    },
                },
            });
        } else {
            const existingLimit = await this.prisma.tx.userTrafficLimits.findUnique({
                where: {
                    userId_categoryUuid: {
                        userId,
                        categoryUuid,
                    },
                },
            });

            if (!existingLimit) {
                return null;
            }

            wasLimitExhausted = existingLimit.isLimited;

            await this.prisma.tx.userTrafficLimits.update({
                where: { uuid: existingLimit.uuid },
                data: {
                    usedTrafficBytes: 0n,
                    isLimited: false,
                    lastTrafficResetAt: lastResetAt,
                    lastTriggeredThreshold: 0,
                },
            });
        }

        let updatedUser = await this.findUniqueByCriteria(
            { id: userId },
            { activeInternalSquads: true },
        );

        if (!updatedUser) {
            return null;
        }

        const hasUncoveredBaseNode =
            updatedUser.trafficLimitBytes === 0n && updatedUser.trafficLimits.length > 0
                ? await this.hasUncoveredBaseNode(userId)
                : false;

        if (
            updatedUser.status === USERS_STATUS.LIMITED &&
            !areAllUserLimitsExhausted(updatedUser, hasUncoveredBaseNode)
        ) {
            await this.prisma.tx.users.update({
                where: { id: userId },
                data: { status: USERS_STATUS.ACTIVE },
            });

            updatedUser = await this.findUniqueByCriteria(
                { id: userId },
                { activeInternalSquads: true },
            );

            if (!updatedUser) {
                return null;
            }
        }

        return {
            user: updatedUser,
            wasGloballyLimited,
            wasLimitExhausted,
        };
    }

    @Transactional()
    public async updateExceededTrafficUsers(): Promise<IUpdateExceededTrafficUsersResult> {
        const now = new Date();

        // Step 1: Lock and update user_traffic ordered by user_traffic.id
        const rawNewlyLimitedBaseUsers = await this.qb.kysely
            .with('lockedUt', (db) =>
                db
                    .selectFrom('userTraffic')
                    .innerJoin('users', 'users.id', 'userTraffic.id')
                    .select(['userTraffic.id', 'users.vlessUuid'])
                    .where('users.status', '=', USERS_STATUS.ACTIVE)
                    .where('userTraffic.isBaseTrafficLimited', '=', false)
                    .where('users.trafficLimitBytes', '>', 0n)
                    .whereRef('userTraffic.usedTrafficBytes', '>=', 'users.trafficLimitBytes')
                    .orderBy('userTraffic.id')
                    .forUpdate('userTraffic'),
            )
            .updateTable('userTraffic')
            .set({ isBaseTrafficLimited: true })
            .from('lockedUt')
            .whereRef('userTraffic.id', '=', 'lockedUt.id')
            .returning(['lockedUt.id as userId', 'lockedUt.vlessUuid'])
            .execute();

        // Step 2: Lock and update user_traffic_limits ordered by user_traffic_limits.uuid
        const newlyLimitedCategories = await this.qb.kysely
            .with('lockedUtl', (db) =>
                db
                    .selectFrom('userTrafficLimits')
                    .innerJoin('users', 'users.id', 'userTrafficLimits.userId')
                    .select([
                        'userTrafficLimits.uuid',
                        'userTrafficLimits.userId',
                        'users.vlessUuid',
                        'userTrafficLimits.categoryUuid',
                    ])
                    .where('users.status', '=', USERS_STATUS.ACTIVE)
                    .where('userTrafficLimits.isLimited', '=', false)
                    .where('userTrafficLimits.trafficLimitBytes', '>', 0n)
                    .whereRef(
                        'userTrafficLimits.usedTrafficBytes',
                        '>=',
                        'userTrafficLimits.trafficLimitBytes',
                    )
                    .orderBy('userTrafficLimits.uuid')
                    .forUpdate('userTrafficLimits'),
            )
            .updateTable('userTrafficLimits')
            .set({ isLimited: true, updatedAt: now })
            .from('lockedUtl')
            .whereRef('userTrafficLimits.uuid', '=', 'lockedUtl.uuid')
            .returning(['lockedUtl.userId', 'lockedUtl.vlessUuid', 'lockedUtl.categoryUuid'])
            .execute();

        // Step 3: Lock and update users ordered by users.id
        const globallyLimitedUsers = await this.qb.kysely
            .with('lockedUsers', (db) =>
                db
                    .selectFrom('users')
                    .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
                    .select('users.id')
                    .where('users.status', '=', USERS_STATUS.ACTIVE)
                    .where(ALL_LIMITS_EXHAUSTED_SQL)
                    .orderBy('users.id')
                    .forUpdate('users'),
            )
            .updateTable('users')
            .set({ status: USERS_STATUS.LIMITED, updatedAt: now })
            .from('lockedUsers')
            .whereRef('users.id', '=', 'lockedUsers.id')
            .returning(['users.id'])
            .execute();

        // Step 4: Exclude globally limited users first, then fetch assigned categories via ANY(string_to_array)
        const globallyLimitedIdSet = new Set(globallyLimitedUsers.map((u) => u.id));
        const remainingBaseUsers = rawNewlyLimitedBaseUsers.filter(
            (u) => !globallyLimitedIdSet.has(u.userId),
        );

        let newlyLimitedBaseUsers: {
            userId: bigint;
            vlessUuid: string;
            assignedCategoryUuids: string[];
        }[] = [];

        if (remainingBaseUsers.length > 0) {
            const remainingBaseIds = remainingBaseUsers.map((u) => u.userId.toString());
            const assignedRows = await this.qb.kysely
                .selectFrom('userTrafficLimits')
                .select(['userId', 'categoryUuid'])
                .where(
                    sql<boolean>`"user_id" = ANY(string_to_array(${remainingBaseIds.join(',')}, ',')::bigint[])`,
                )
                .execute();

            const categoriesByUserId = new Map<bigint, string[]>();
            for (const row of assignedRows) {
                const list = categoriesByUserId.get(row.userId);
                if (list) {
                    list.push(row.categoryUuid);
                } else {
                    categoriesByUserId.set(row.userId, [row.categoryUuid]);
                }
            }

            newlyLimitedBaseUsers = remainingBaseUsers.map((u) => ({
                userId: u.userId,
                vlessUuid: u.vlessUuid,
                assignedCategoryUuids: categoriesByUserId.get(u.userId) ?? [],
            }));
        }

        return {
            globallyLimitedUsers,
            newlyLimitedCategories,
            newlyLimitedBaseUsers,
        };
    }

    public async findUsersByExpireAt(start: Date, end: Date): Promise<{ id: bigint }[]> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .select('id')
            .where('expireAt', '>=', start)
            .where('expireAt', '<=', end)
            .execute();
        return result.map((value) => ({ id: value.id }));
    }

    public async updateExpiredUsers(): Promise<{ id: bigint }[]> {
        // UPDATE "public"."users" SET "status" = $1, "updated_at" = $2 WHERE ("public"."users"."status" IN ($3,$4) AND "public"."users"."expire_at" < $5) RETURNING "public"."users"."uuid"
        const result = await this.prisma.tx.users.updateManyAndReturn({
            select: {
                id: true,
            },
            where: {
                AND: [
                    {
                        status: {
                            in: [USERS_STATUS.ACTIVE, USERS_STATUS.LIMITED],
                        },
                    },
                    {
                        expireAt: {
                            lt: new Date(),
                        },
                    },
                ],
            },
            data: {
                status: USERS_STATUS.EXPIRED,
            },
        });

        return result;
    }

    private get baseUsersQb() {
        return this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id');
    }

    public async getAllUsers({
        start,
        size,
        filters,
        filterModes,
        sorting,
    }: GetUsersQueryDto): Promise<[UserEntity[], number]> {
        let qb = this.baseUsersQb
            .selectAll()
            .select((eb) => [this.includeActiveInternalSquads(eb), this.includeTrafficLimits(eb)]);

        if (filters?.length) {
            qb = this.applyUsersFilters(qb, filters, filterModes);
        }

        if (sorting?.length) {
            for (const sort of sorting) {
                if (sort.id === 'usedTrafficPercentage') {
                    qb = qb.orderBy(
                        sql`(${EFFECTIVE_USED_TRAFFIC_SQL})::numeric / NULLIF(${EFFECTIVE_TRAFFIC_LIMIT_SQL}, 0)`,
                        (ob) => (sort.desc ? ob.desc() : ob.asc()).nullsLast(),
                    );
                    continue;
                }

                if (sort.id === 'usedTrafficBytes') {
                    qb = qb.orderBy(EFFECTIVE_USED_TRAFFIC_SQL, (ob) =>
                        (sort.desc ? ob.desc() : ob.asc()).nullsLast(),
                    );
                    continue;
                }

                if (sort.id === 'trafficLimitBytes') {
                    qb = qb.orderBy(EFFECTIVE_TRAFFIC_LIMIT_SQL, (ob) =>
                        (sort.desc ? ob.desc() : ob.asc()).nullsLast(),
                    );
                    continue;
                }

                const sortId = sort.id === 'id' ? 'users.id' : sort.id;
                qb = qb.orderBy(sql.ref(sortId), (ob) =>
                    (sort.desc ? ob.desc() : ob.asc()).nullsLast(),
                );
            }
        } else {
            qb = qb.orderBy('users.id', 'desc');
        }

        const { rows, count } = await paginateQuery(qb, { offset: start, limit: size });

        return [rows.map((u) => new UserEntity(u)), count];
    }

    public async getUsersStream(dto: GetUsersStreamQueryDto): Promise<{
        users: UserEntity[];
        nextCursor: string | null;
        hasMore: boolean;
    }> {
        const {
            cursor,
            size,
            status,
            trafficLimitStrategy,
            telegramId,
            email,
            tag,
            externalSquadUuid,
        } = dto;

        let qb = this.baseUsersQb
            .selectAll()
            .select((eb) => [this.includeActiveInternalSquads(eb), this.includeTrafficLimits(eb)]);

        if (cursor) {
            qb = qb.where('users.id', '>', BigInt(cursor));
        }

        if (status) {
            qb = qb.where('users.status', '=', status);
        }
        if (trafficLimitStrategy) {
            qb = qb.where('users.trafficLimitStrategy', '=', trafficLimitStrategy);
        }
        if (telegramId !== undefined) {
            qb = qb.where('users.telegramId', '=', BigInt(telegramId));
        }
        if (email) {
            qb = qb.where('users.email', '=', email);
        }
        if (tag) {
            qb = qb.where('users.tag', '=', tag);
        }
        if (externalSquadUuid) {
            qb = qb.where('users.externalSquadUuid', '=', getKyselyUuid(externalSquadUuid));
        }

        const rows = await qb
            .orderBy('users.id', 'asc')
            .limit(size + 1)
            .execute();

        const hasMore = rows.length > size;
        if (hasMore) {
            rows.pop();
        }

        return {
            users: rows.map((u) => new UserEntity(u)),
            nextCursor: hasMore ? rows[rows.length - 1].id.toString() : null,
            hasMore,
        };
    }

    private applyUsersFilters(
        qb: any,
        filters: GetUsersQueryDto['filters'],
        filterModes?: GetUsersQueryDto['filterModes'],
    ) {
        for (const filter of filters ?? []) {
            if (!(filter.id in USERS_FILTER_COLUMN_MAP)) continue;
            if (Array.isArray(filter.value) && filter.value.length === 0) {
                continue;
            }

            const mode = filterModes?.[filter.id] ?? 'contains';

            if (
                ['createdAt', 'expireAt', 'lastTrafficResetAt', 'userTraffic.onlineAt'].includes(
                    filter.id,
                )
            ) {
                qb = qb.where(
                    USERS_FILTER_COLUMN_MAP[filter.id as AllowedUsersFilterId],
                    '=',
                    new Date(filter.value as string),
                );
                continue;
            }

            if (filter.id === 'id') {
                try {
                    qb = qb.where(USERS_FILTER_COLUMN_MAP.id, '=', BigInt(filter.value as string));
                } catch {
                    qb = qb.where(sql<boolean>`false`);
                }
                continue;
            }

            if (filter.id === 'telegramId') {
                try {
                    BigInt(filter.value as string);
                    qb = qb.where(sql`CAST(telegram_id AS TEXT)`, 'like', `%${filter.value}%`);
                } catch {
                    qb = qb.where(sql<boolean>`false`);
                }
                continue;
            }

            if (filter.id === 'vlessUuid') {
                qb = qb.where(sql`"vless_uuid"::text`, 'ilike', `%${filter.value}%`);
                continue;
            }

            if (filter.id === 'externalSquadUuid') {
                qb = qb.where('externalSquadUuid', '=', getKyselyUuid(filter.value as string));
                continue;
            }

            if (filter.id === 'activeInternalSquads') {
                qb = qb.where('users.id', 'in', (eb: any) =>
                    eb
                        .selectFrom('internalSquadMembers')
                        .select('internalSquadMembers.userId')
                        .where(
                            'internalSquadMembers.internalSquadUuid',
                            '=',
                            getKyselyUuid(filter.value as string),
                        ),
                );
                continue;
            }

            if (filter.id === 'nodeName') {
                qb = qb.where(
                    'userTraffic.lastConnectedNodeUuid',
                    '=',
                    getKyselyUuid(filter.value as string),
                );
                continue;
            }

            const value = NUMERIC_FILTER_IDS.has(filter.id) ? Number(filter.value) : filter.value;

            const col = USERS_FILTER_COLUMN_MAP[filter.id as AllowedUsersFilterId];
            switch (mode) {
                case 'equals':
                    if (Array.isArray(filter.value) && filter.value.length > 0) {
                        qb = qb.where(col, 'in', filter.value);
                    } else {
                        qb = qb.where(col, '=', value);
                    }
                    break;
                case 'startsWith':
                    qb = qb.where(col, 'like', `${value}%`);
                    break;
                case 'endsWith':
                    qb = qb.where(col, 'like', `%${value}`);
                    break;
                case 'greaterThan':
                    qb = qb.where(col, '>', value);
                    break;
                case 'greaterThanOrEqualTo':
                    qb = qb.where(col, '>=', value);
                    break;
                case 'lessThan':
                    qb = qb.where(col, '<', value);
                    break;
                case 'lessThanOrEqualTo':
                    qb = qb.where(col, '<=', value);
                    break;
                case 'between': {
                    const [from, to] = filter.value as [string | null, string | null];
                    const castFn = NUMERIC_FILTER_IDS.has(filter.id) ? Number : (v: string) => v;
                    if (from !== null && from !== undefined && from !== '') {
                        qb = qb.where(col, '>=', castFn(from));
                    }
                    if (to !== null && to !== undefined && to !== '') {
                        qb = qb.where(col, '<=', castFn(to));
                    }
                    break;
                }
                default:
                    qb = qb.where(col, 'ilike', `%${value}%`);
            }
        }

        return qb;
    }

    public async getUsersWithPagination({
        start,
        size,
    }: {
        start: number;
        size: number;
    }): Promise<[UserEntity[], number]> {
        const [users, total] = await Promise.all([
            this.qb.kysely
                .selectFrom('users')
                .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
                .selectAll()
                .select((eb) => [
                    this.includeActiveInternalSquads(eb),
                    this.includeTrafficLimits(eb),
                ])
                .offset(start)
                .limit(size)
                .orderBy('users.id', 'desc')
                .execute(),
            this.qb.kysely
                .selectFrom('users')
                .select((eb) => eb.fn.countAll().as('count'))
                .executeTakeFirstOrThrow(),
        ]);

        const usersResult = users.map((user) => new UserEntity(user));

        return [usersResult, Number(total.count)];
    }

    @Transactional()
    public async update(dto: IUpdateUserDto): Promise<UserEntity | null> {
        const { id, activeInternalSquads, trafficLimits, isBaseTrafficLimited, ...data } = dto;

        await this.prisma.tx.users.update({
            select: {
                id: true,
            },
            where: { id },
            data: {
                ...data,
                ...(isBaseTrafficLimited !== undefined
                    ? {
                          traffic: {
                              update: {
                                  isBaseTrafficLimited,
                              },
                          },
                      }
                    : {}),
            },
        });

        if (activeInternalSquads) {
            await this.removeUserFromInternalSquads(id);
            await this.addUserToInternalSquads(id, activeInternalSquads);
        }

        if (trafficLimits !== undefined) {
            const existingLimits = await this.prisma.tx.userTrafficLimits.findMany({
                where: { userId: id },
            });

            const existingByCategory = new Map(
                existingLimits.map((limit) => [limit.categoryUuid, limit]),
            );
            const incomingCategoryUuids = new Set(trafficLimits.map((limit) => limit.categoryUuid));

            const removedUuids = existingLimits
                .filter((limit) => !incomingCategoryUuids.has(limit.categoryUuid))
                .map((limit) => limit.uuid);

            if (removedUuids.length > 0) {
                await this.prisma.tx.userTrafficLimits.deleteMany({
                    where: { uuid: { in: removedUuids } },
                });
            }

            const toInsert: {
                userId: bigint;
                categoryUuid: string;
                trafficLimitBytes: bigint;
                trafficLimitStrategy: TResetPeriods;
                usedTrafficBytes: bigint;
                lifetimeUsedTrafficBytes: bigint;
                isLimited: boolean;
            }[] = [];

            for (const incoming of trafficLimits) {
                const existing = existingByCategory.get(incoming.categoryUuid);
                if (existing) {
                    const limitChanged = existing.trafficLimitBytes !== incoming.trafficLimitBytes;
                    const isLimited =
                        incoming.trafficLimitBytes > 0n &&
                        existing.usedTrafficBytes >= incoming.trafficLimitBytes;

                    if (
                        limitChanged ||
                        existing.trafficLimitStrategy !== incoming.trafficLimitStrategy ||
                        existing.isLimited !== isLimited
                    ) {
                        await this.prisma.tx.userTrafficLimits.update({
                            where: { uuid: existing.uuid },
                            data: {
                                trafficLimitBytes: incoming.trafficLimitBytes,
                                trafficLimitStrategy: incoming.trafficLimitStrategy,
                                isLimited,
                                ...(limitChanged ? { lastTriggeredThreshold: 0 } : {}),
                            },
                        });
                    }
                } else {
                    toInsert.push({
                        userId: id,
                        categoryUuid: incoming.categoryUuid,
                        trafficLimitBytes: incoming.trafficLimitBytes,
                        trafficLimitStrategy: incoming.trafficLimitStrategy,
                        usedTrafficBytes: 0n,
                        lifetimeUsedTrafficBytes: 0n,
                        isLimited: false,
                    });
                }
            }

            if (toInsert.length > 0) {
                await this.prisma.tx.userTrafficLimits.createMany({
                    data: toInsert,
                });
            }
        }

        return await this.findUniqueByCriteria({ id }, { activeInternalSquads: true });
    }

    @Transactional()
    public async updateWithReconciliation(
        dto: IUpdateUserDto,
        explicitStatus?: TUsersStatus,
    ): Promise<{
        user: UserEntity;
        statusTransition: 'NONE' | 'TO_ACTIVE' | 'TO_LIMITED';
    } | null> {
        const {
            id,
            activeInternalSquads,
            trafficLimits,
            isBaseTrafficLimited: _ignoredBaseFlag,
            ...data
        } = dto;

        await this.prisma.tx.users.update({
            select: {
                id: true,
            },
            where: { id },
            data,
        });

        if (activeInternalSquads) {
            await this.removeUserFromInternalSquads(id);
            await this.addUserToInternalSquads(id, activeInternalSquads);
        }

        const freshBase = await this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
            .select([
                'users.trafficLimitBytes',
                'users.status',
                'userTraffic.usedTrafficBytes',
                'userTraffic.isBaseTrafficLimited',
            ])
            .where('users.id', '=', id)
            .forUpdate('userTraffic')
            .executeTakeFirst();

        if (!freshBase) {
            return null;
        }

        const freshBaseLimit = BigInt(freshBase.trafficLimitBytes);
        const freshBaseUsed = BigInt(freshBase.usedTrafficBytes);
        const nextIsBaseTrafficLimited = freshBaseLimit > 0n && freshBaseUsed >= freshBaseLimit;

        if (freshBase.isBaseTrafficLimited !== nextIsBaseTrafficLimited) {
            await this.prisma.tx.userTraffic.update({
                where: { id },
                data: { isBaseTrafficLimited: nextIsBaseTrafficLimited },
            });
        }

        if (trafficLimits !== undefined) {
            const existingLimits = await this.qb.kysely
                .selectFrom('userTrafficLimits')
                .selectAll()
                .where('userId', '=', id)
                .orderBy('uuid')
                .forUpdate()
                .execute();

            const existingByCategory = new Map(
                existingLimits.map((limit) => [limit.categoryUuid, limit]),
            );
            const incomingCategoryUuids = new Set(trafficLimits.map((limit) => limit.categoryUuid));

            const removedUuids = existingLimits
                .filter((limit) => !incomingCategoryUuids.has(limit.categoryUuid))
                .map((limit) => limit.uuid);

            if (removedUuids.length > 0) {
                await this.prisma.tx.userTrafficLimits.deleteMany({
                    where: { uuid: { in: removedUuids } },
                });
            }

            const toInsert: {
                userId: bigint;
                categoryUuid: string;
                trafficLimitBytes: bigint;
                trafficLimitStrategy: TResetPeriods;
                usedTrafficBytes: bigint;
                lifetimeUsedTrafficBytes: bigint;
                isLimited: boolean;
            }[] = [];

            for (const incoming of trafficLimits) {
                const existing = existingByCategory.get(incoming.categoryUuid);
                if (existing) {
                    const existingLimitBytes = BigInt(existing.trafficLimitBytes);
                    const existingUsedBytes = BigInt(existing.usedTrafficBytes);
                    const limitChanged = existingLimitBytes !== incoming.trafficLimitBytes;
                    const isLimited =
                        incoming.trafficLimitBytes > 0n &&
                        existingUsedBytes >= incoming.trafficLimitBytes;

                    if (
                        limitChanged ||
                        existing.trafficLimitStrategy !== incoming.trafficLimitStrategy ||
                        existing.isLimited !== isLimited
                    ) {
                        await this.prisma.tx.userTrafficLimits.update({
                            where: { uuid: existing.uuid },
                            data: {
                                trafficLimitBytes: incoming.trafficLimitBytes,
                                trafficLimitStrategy: incoming.trafficLimitStrategy,
                                isLimited,
                                ...(limitChanged ? { lastTriggeredThreshold: 0 } : {}),
                            },
                        });
                    }
                } else {
                    toInsert.push({
                        userId: id,
                        categoryUuid: incoming.categoryUuid,
                        trafficLimitBytes: incoming.trafficLimitBytes,
                        trafficLimitStrategy: incoming.trafficLimitStrategy,
                        usedTrafficBytes: 0n,
                        lifetimeUsedTrafficBytes: 0n,
                        isLimited: false,
                    });
                }
            }

            if (toInsert.length > 0) {
                await this.prisma.tx.userTrafficLimits.createMany({
                    data: toInsert,
                });
            }
        } else {
            await this.qb.kysely
                .with('lockedUtl', (db) =>
                    db
                        .selectFrom('userTrafficLimits')
                        .select('uuid')
                        .where('userId', '=', id)
                        .where(
                            sql<boolean>`"user_traffic_limits"."is_limited" IS DISTINCT FROM ("user_traffic_limits"."traffic_limit_bytes" > 0 AND "user_traffic_limits"."used_traffic_bytes" >= "user_traffic_limits"."traffic_limit_bytes")`,
                        )
                        .orderBy('uuid')
                        .forUpdate(),
                )
                .updateTable('userTrafficLimits')
                .from('lockedUtl')
                .whereRef('userTrafficLimits.uuid', '=', 'lockedUtl.uuid')
                .set({
                    isLimited: sql<boolean>`("user_traffic_limits"."traffic_limit_bytes" > 0 AND "user_traffic_limits"."used_traffic_bytes" >= "user_traffic_limits"."traffic_limit_bytes")`,
                    updatedAt: new Date(),
                })
                .execute();
        }

        let updatedUser = await this.findUniqueByCriteria({ id }, { activeInternalSquads: true });

        if (!updatedUser) {
            return null;
        }

        const hasUncoveredBaseNode =
            updatedUser.trafficLimitBytes === 0n && updatedUser.trafficLimits.length > 0
                ? await this.hasUncoveredBaseNode(id)
                : false;

        const limitsExhausted = areAllUserLimitsExhausted(updatedUser, hasUncoveredBaseNode);
        let statusTransition: 'NONE' | 'TO_ACTIVE' | 'TO_LIMITED' = 'NONE';

        if (
            updatedUser.status === USERS_STATUS.LIMITED &&
            !limitsExhausted &&
            explicitStatus !== USERS_STATUS.DISABLED
        ) {
            await this.prisma.tx.users.update({
                where: { id },
                data: { status: USERS_STATUS.ACTIVE },
            });
            statusTransition = 'TO_ACTIVE';
            updatedUser = await this.findUniqueByCriteria({ id }, { activeInternalSquads: true });
            if (!updatedUser) {
                return null;
            }
        } else if (
            updatedUser.status === USERS_STATUS.ACTIVE &&
            limitsExhausted &&
            explicitStatus !== USERS_STATUS.DISABLED
        ) {
            await this.prisma.tx.users.update({
                where: { id },
                data: { status: USERS_STATUS.LIMITED },
            });
            statusTransition = 'TO_LIMITED';
            updatedUser = await this.findUniqueByCriteria({ id }, { activeInternalSquads: true });
            if (!updatedUser) {
                return null;
            }
        }

        return {
            user: updatedUser,
            statusTransition,
        };
    }

    private async hasUncoveredBaseNode(userId: bigint): Promise<boolean> {
        const row = await this.qb.kysely
            .selectFrom('nodes')
            .select(sql.lit(1).as('one'))
            .where('nodes.isDisabled', '=', false)
            .where((eb) =>
                eb.or([
                    eb('nodes.trafficLimitCategoryUuid', 'is', null),
                    eb.not(
                        eb.exists(
                            eb
                                .selectFrom('userTrafficLimits')
                                .select(sql.lit(1).as('one'))
                                .where('userTrafficLimits.userId', '=', userId)
                                .whereRef(
                                    'userTrafficLimits.categoryUuid',
                                    '=',
                                    'nodes.trafficLimitCategoryUuid',
                                ),
                        ),
                    ),
                ]),
            )
            .limit(1)
            .executeTakeFirst();

        return row !== undefined;
    }

    public async updateUserStatus(id: bigint, status: TUsersStatus): Promise<boolean> {
        const result = await this.qb.kysely
            .updateTable('users')
            .set({ status })
            .where('id', '=', id)
            .clearReturning()
            .executeTakeFirstOrThrow();

        return !!result;
    }

    public async findUniqueByCriteria(
        dto: Partial<Pick<BaseUserEntity, 'shortUuid' | 'username' | 'id'>>,
        includeOptions: {
            activeInternalSquads: boolean;
        } = {
            activeInternalSquads: true,
        },
    ): Promise<UserEntity | null> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
            .selectAll()
            .select((eb) => this.includeTrafficLimits(eb))
            .$if(includeOptions.activeInternalSquads, (qb) =>
                qb.select((eb) => this.includeActiveInternalSquads(eb)),
            )
            .where((eb) => {
                if (dto.id !== undefined) return eb('users.id', '=', dto.id);
                if (dto.username !== undefined) return eb('username', '=', dto.username);
                if (dto.shortUuid !== undefined) return eb('shortUuid', '=', dto.shortUuid);

                throw new Error('findUniqueByCriteria: no criteria provided');
            })
            .executeTakeFirst();

        if (!result) {
            return null;
        }

        return new UserEntity(result);
    }

    public async findFirstByCriteria(dto: Partial<BaseUserEntity>): Promise<null | BaseUserEntity> {
        const result = await this.prisma.tx.users.findFirst({
            where: dto,
        });

        if (!result) {
            return null;
        }

        return this.userConverter.fromPrismaModelToEntity(result);
    }

    public async deleteById(userId: bigint): Promise<boolean> {
        const result = await this.prisma.tx.users.delete({ where: { id: userId } });
        return !!result;
    }

    public async getUserStats(): Promise<IUserStats> {
        const statusCounts = await this.prisma.tx.users.groupBy({
            by: ['status'],
            _count: {
                status: true,
            },
            where: {
                status: {
                    in: Object.values(USERS_STATUS),
                },
            },
        });

        const formattedStatusCounts = Object.values(USERS_STATUS).reduce(
            (acc, status) => ({
                ...acc,
                [status]: statusCounts.find((item) => item.status === status)?._count.status || 0,
            }),
            {} as Record<TUsersStatus, number>,
        );

        const totalUsers = Object.values(formattedStatusCounts).reduce(
            (acc, count) => acc + count,
            0,
        );

        return {
            statusCounts: formattedStatusCounts,
            totalUsers,
        };
    }

    public async getUserOnlineStats(): Promise<IUserOnlineStats> {
        const now = dayjs().utc();

        const result = await this.qb.kysely
            .selectFrom('userTraffic')
            .select((eb) => [
                eb.fn
                    .count('userTraffic.id')
                    .filterWhere('userTraffic.onlineAt', '>=', now.subtract(30, 'second').toDate())
                    .as('onlineNow'),
                eb.fn
                    .count('userTraffic.id')
                    .filterWhere('userTraffic.onlineAt', '>=', now.subtract(1, 'day').toDate())
                    .as('lastDay'),
                eb.fn
                    .count('userTraffic.id')
                    .filterWhere('userTraffic.onlineAt', '>=', now.subtract(1, 'week').toDate())
                    .as('lastWeek'),
                eb.fn
                    .count('userTraffic.id')
                    .filterWhere('userTraffic.onlineAt', 'is', null)
                    .as('neverOnline'),
            ])
            .executeTakeFirstOrThrow();

        return {
            onlineNow: Number(result.onlineNow),
            lastDay: Number(result.lastDay),
            lastWeek: Number(result.lastWeek),
            neverOnline: Number(result.neverOnline),
        };
    }

    public async resetUserTraffic(
        strategy: TResetPeriods,
        batchSize: number = 50_000,
    ): Promise<bigint[]> {
        const restoredActiveUserIdSet = new Set<bigint>();
        const now = new Date();

        let targetIdsQuery = this.qb.kysely
            .selectFrom('users')
            .select('users.id')
            .where('users.trafficLimitStrategy', '=', strategy)
            .where('users.status', '!=', USERS_STATUS.LIMITED)
            .orderBy('users.id');

        if (strategy === 'MONTH_ROLLING') {
            targetIdsQuery = targetIdsQuery
                .where(
                    sql`("users"."created_at" + interval '1 month')::date`,
                    '<=',
                    sql`CURRENT_DATE`,
                )
                .where(
                    sql`LEAST(
                                EXTRACT(DAY FROM "users"."created_at"),
                                EXTRACT(DAY FROM date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')
                            )`,
                    '=',
                    sql`EXTRACT(DAY FROM CURRENT_DATE)`,
                );
        }

        const targetIds = await targetIdsQuery.execute();

        this.logger.log(`Found ${targetIds.length} users with strategy ${strategy} to reset`);

        if (targetIds.length > 0) {
            const startTime = getTime();

            for (let i = 0; i < targetIds.length; i += batchSize) {
                const batchIds = targetIds.slice(i, i + batchSize);
                const batchStartTime = getTime();

                const restoredRows = await this.qb.kysely
                    .with('lockedUsers', (db) =>
                        db
                            .selectFrom('users')
                            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
                            .select([
                                'users.id',
                                'users.status',
                                'userTraffic.isBaseTrafficLimited as wasBaseLimited',
                            ])
                            .where(
                                sql<boolean>`"users"."id" = ANY(string_to_array(${batchIds.map((r) => r.id).join(',')}, ',')::bigint[])`,
                            )
                            .where('users.status', '!=', USERS_STATUS.LIMITED)
                            .orderBy('users.id')
                            .forUpdate(),
                    )
                    .with('updateUsers', (db) =>
                        db
                            .updateTable('users')
                            .from('lockedUsers')
                            .whereRef('users.id', '=', 'lockedUsers.id')
                            .set({
                                lastTrafficResetAt: now,
                                lastTriggeredThreshold: 0,
                            })
                            .returning([
                                'users.id',
                                'lockedUsers.status',
                                'lockedUsers.wasBaseLimited',
                            ]),
                    )
                    .with('updateTraffic', (db) =>
                        db
                            .updateTable('userTraffic')
                            .from('updateUsers')
                            .whereRef('userTraffic.id', '=', 'updateUsers.id')
                            .set({
                                usedTrafficBytes: 0n,
                                isBaseTrafficLimited: false,
                            })
                            .returning([
                                'userTraffic.id',
                                'updateUsers.status',
                                'updateUsers.wasBaseLimited',
                            ]),
                    )
                    .selectFrom('updateTraffic')
                    .select('id')
                    .where('status', '=', USERS_STATUS.ACTIVE)
                    .where('wasBaseLimited', '=', true)
                    .execute();

                for (const row of restoredRows) {
                    restoredActiveUserIdSet.add(row.id);
                }

                this.logger.log(
                    `Reset batch ${Math.min(i + batchSize, targetIds.length)} of ${targetIds.length} users in ${formatExecutionTime(batchStartTime)}`,
                );
            }

            this.logger.log(
                `Reset completed: ${targetIds.length} users in ${formatExecutionTime(startTime)} for strategy ${strategy}`,
            );
        }

        let limitTargetUuidsQuery = this.qb.kysely
            .selectFrom('userTrafficLimits')
            .innerJoin('users', 'users.id', 'userTrafficLimits.userId')
            .select('userTrafficLimits.uuid')
            .where('userTrafficLimits.trafficLimitStrategy', '=', strategy)
            .where('users.status', '!=', USERS_STATUS.LIMITED)
            .orderBy('userTrafficLimits.uuid');

        if (strategy === 'MONTH_ROLLING') {
            limitTargetUuidsQuery = limitTargetUuidsQuery
                .where(
                    sql`("user_traffic_limits"."created_at" + interval '1 month')::date`,
                    '<=',
                    sql`CURRENT_DATE`,
                )
                .where(
                    sql`LEAST(
                                EXTRACT(DAY FROM "user_traffic_limits"."created_at"),
                                EXTRACT(DAY FROM date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')
                            )`,
                    '=',
                    sql`EXTRACT(DAY FROM CURRENT_DATE)`,
                );
        }

        const limitTargetUuids = await limitTargetUuidsQuery.execute();

        this.logger.log(
            `Found ${limitTargetUuids.length} user traffic limits with strategy ${strategy} to reset`,
        );

        if (limitTargetUuids.length > 0) {
            const startTime = getTime();

            for (let i = 0; i < limitTargetUuids.length; i += batchSize) {
                const batchUuids = limitTargetUuids.slice(i, i + batchSize);
                const batchStartTime = getTime();

                const restoredRows = await this.qb.kysely
                    .with('lockedLimits', (db) =>
                        db
                            .selectFrom('userTrafficLimits')
                            .innerJoin('users', 'users.id', 'userTrafficLimits.userId')
                            .select([
                                'userTrafficLimits.uuid',
                                'userTrafficLimits.userId',
                                'users.status',
                                'userTrafficLimits.isLimited as wasLimited',
                            ])
                            .where(
                                sql<boolean>`"user_traffic_limits"."uuid" = ANY(string_to_array(${batchUuids.map((r) => r.uuid).join(',')}, ',')::uuid[])`,
                            )
                            .where('users.status', '!=', USERS_STATUS.LIMITED)
                            .orderBy('userTrafficLimits.uuid')
                            .forUpdate('userTrafficLimits'),
                    )
                    .with('updatedLimits', (db) =>
                        db
                            .updateTable('userTrafficLimits')
                            .from('lockedLimits')
                            .whereRef('userTrafficLimits.uuid', '=', 'lockedLimits.uuid')
                            .set({
                                usedTrafficBytes: 0n,
                                isLimited: false,
                                lastTrafficResetAt: now,
                                lastTriggeredThreshold: 0,
                                updatedAt: now,
                            })
                            .returning([
                                'userTrafficLimits.userId',
                                'lockedLimits.status',
                                'lockedLimits.wasLimited',
                            ]),
                    )
                    .selectFrom('updatedLimits')
                    .select('userId')
                    .distinct()
                    .where('status', '=', USERS_STATUS.ACTIVE)
                    .where('wasLimited', '=', true)
                    .execute();

                for (const row of restoredRows) {
                    restoredActiveUserIdSet.add(row.userId);
                }

                this.logger.log(
                    `Reset category limits batch ${Math.min(i + batchSize, limitTargetUuids.length)} of ${limitTargetUuids.length} in ${formatExecutionTime(batchStartTime)}`,
                );
            }

            this.logger.log(
                `Category limits reset completed: ${limitTargetUuids.length} limits in ${formatExecutionTime(startTime)} for strategy ${strategy}`,
            );
        }

        return Array.from(restoredActiveUserIdSet);
    }

    @Transactional()
    public async resetLimitedUserTraffic(strategy: TResetPeriods): Promise<{ id: bigint }[]> {
        const now = new Date();
        const touchedUserIdSet = new Set<bigint>();

        // Lock candidate LIMITED users first in deterministic id order so lock acquisition
        // strictly follows: users (ORDER BY id) -> user_traffic (ORDER BY id) -> user_traffic_limits (ORDER BY uuid)
        await this.qb.kysely
            .selectFrom('users')
            .select('users.id')
            .where('users.status', '=', USERS_STATUS.LIMITED)
            .where((eb) =>
                eb.or([
                    eb('users.trafficLimitStrategy', '=', strategy),
                    eb.exists(
                        eb
                            .selectFrom('userTrafficLimits')
                            .select(sql.lit(1).as('one'))
                            .whereRef('userTrafficLimits.userId', '=', 'users.id')
                            .where('userTrafficLimits.trafficLimitStrategy', '=', strategy),
                    ),
                ]),
            )
            .orderBy('users.id')
            .forUpdate()
            .execute();

        let targetIdsQuery = this.qb.kysely
            .selectFrom('users')
            .select('users.id')
            .where('users.trafficLimitStrategy', '=', strategy)
            .where('users.status', '=', USERS_STATUS.LIMITED)
            .orderBy('users.id')
            .forUpdate();

        if (strategy === 'MONTH_ROLLING') {
            targetIdsQuery = targetIdsQuery
                .where(
                    sql`("users"."created_at" + interval '1 month')::date`,
                    '<=',
                    sql`CURRENT_DATE`,
                )
                .where(
                    sql`LEAST(
                            EXTRACT(DAY FROM "users"."created_at"),
                            EXTRACT(DAY FROM date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')
                        )`,
                    '=',
                    sql`EXTRACT(DAY FROM CURRENT_DATE)`,
                );
        }

        const touchedBaseUsers = await this.qb.kysely
            .with('targetUsers', () => targetIdsQuery)
            .with('updateUsers', (db) =>
                db
                    .updateTable('users')
                    .from('targetUsers')
                    .whereRef('users.id', '=', 'targetUsers.id')
                    .set({
                        lastTrafficResetAt: now,
                        lastTriggeredThreshold: 0,
                    })
                    .returning('users.id'),
            )
            .updateTable('userTraffic')
            .from('updateUsers')
            .whereRef('userTraffic.id', '=', 'updateUsers.id')
            .set({
                usedTrafficBytes: 0n,
                isBaseTrafficLimited: false,
            })
            .returning('userTraffic.id')
            .execute();

        for (const row of touchedBaseUsers) {
            touchedUserIdSet.add(row.id);
        }

        let limitTargetQuery = this.qb.kysely
            .selectFrom('userTrafficLimits')
            .innerJoin('users', 'users.id', 'userTrafficLimits.userId')
            .select('userTrafficLimits.uuid')
            .where('userTrafficLimits.trafficLimitStrategy', '=', strategy)
            .where('users.status', '=', USERS_STATUS.LIMITED)
            .orderBy('userTrafficLimits.uuid')
            .forUpdate('userTrafficLimits');

        if (strategy === 'MONTH_ROLLING') {
            limitTargetQuery = limitTargetQuery
                .where(
                    sql`("user_traffic_limits"."created_at" + interval '1 month')::date`,
                    '<=',
                    sql`CURRENT_DATE`,
                )
                .where(
                    sql`LEAST(
                            EXTRACT(DAY FROM "user_traffic_limits"."created_at"),
                            EXTRACT(DAY FROM date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')
                        )`,
                    '=',
                    sql`EXTRACT(DAY FROM CURRENT_DATE)`,
                );
        }

        const touchedLimitUsers = await this.qb.kysely
            .with('targetLimits', () => limitTargetQuery)
            .updateTable('userTrafficLimits')
            .from('targetLimits')
            .whereRef('userTrafficLimits.uuid', '=', 'targetLimits.uuid')
            .set({
                usedTrafficBytes: 0n,
                isLimited: false,
                lastTrafficResetAt: now,
                lastTriggeredThreshold: 0,
                updatedAt: now,
            })
            .returning('userTrafficLimits.userId as id')
            .execute();

        for (const row of touchedLimitUsers) {
            touchedUserIdSet.add(row.id);
        }

        if (touchedUserIdSet.size === 0) {
            return [];
        }

        const reactivatedIds = await this.reconcileLimitedUsersByIds(Array.from(touchedUserIdSet));

        return reactivatedIds.map((id) => ({ id }));
    }

    public async reconcileLimitedUsersByIds(userIds: bigint[]): Promise<bigint[]> {
        if (userIds.length === 0) {
            return [];
        }

        const result = await this.qb.kysely
            .with('lockedUsers', (db) =>
                db
                    .selectFrom('users')
                    .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
                    .select('users.id')
                    .where('users.status', '=', USERS_STATUS.LIMITED)
                    .where(
                        sql<boolean>`"users"."id" = ANY(string_to_array(${userIds.map((id) => id.toString()).join(',')}, ',')::bigint[])`,
                    )
                    .where(NOT_ALL_LIMITS_EXHAUSTED_SQL)
                    .orderBy('users.id')
                    .forUpdate('users'),
            )
            .updateTable('users')
            .set({ status: USERS_STATUS.ACTIVE, updatedAt: new Date() })
            .from('lockedUsers')
            .whereRef('users.id', '=', 'lockedUsers.id')
            .returning(['users.id'])
            .execute();

        return result.map((row) => row.id);
    }

    public async deleteManyByStatus(status: TUsersStatus, limit?: number): Promise<number> {
        const result = await this.qb.kysely
            .deleteFrom('users')
            .where('id', 'in', (eb) =>
                eb
                    .selectFrom('users')
                    .select('id')
                    .where('status', '=', status)
                    .limit(limit ?? 30000),
            )
            .executeTakeFirst();

        return Number(result?.numDeletedRows ?? 0n);
    }

    public async *getUsersForConfigStream(
        activeInbounds: ConfigProfileInboundEntity[],
        trafficLimitCategoryUuid: string | null = null,
    ): AsyncGenerator<UserForConfigEntity[]> {
        const BATCH_SIZE = 100_000;
        let lastTId: bigint | null = null;
        let hasMoreData = true;

        while (hasMoreData) {
            const builder = this.qb.kysely
                .selectFrom('users')
                .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
                .where('users.status', '=', USERS_STATUS.ACTIVE)
                .$if(trafficLimitCategoryUuid !== null, (qb) =>
                    qb
                        .leftJoin('userTrafficLimits', (join) =>
                            join
                                .onRef('userTrafficLimits.userId', '=', 'users.id')
                                .on(
                                    'userTrafficLimits.categoryUuid',
                                    '=',
                                    getKyselyUuid(trafficLimitCategoryUuid!),
                                ),
                        )
                        .where((eb) =>
                            eb.or([
                                eb.and([
                                    eb('userTrafficLimits.uuid', 'is not', null),
                                    eb('userTrafficLimits.isLimited', '=', false),
                                ]),
                                eb.and([
                                    eb('userTrafficLimits.uuid', 'is', null),
                                    eb('userTraffic.isBaseTrafficLimited', '=', false),
                                ]),
                            ]),
                        ),
                )
                .$if(trafficLimitCategoryUuid === null, (qb) =>
                    qb.where('userTraffic.isBaseTrafficLimited', '=', false),
                )
                .innerJoin('internalSquadMembers', 'internalSquadMembers.userId', 'users.id')
                .innerJoin(
                    'internalSquadInbounds',
                    'internalSquadInbounds.internalSquadUuid',
                    'internalSquadMembers.internalSquadUuid',
                )
                .innerJoin(
                    'configProfileInbounds',
                    'configProfileInbounds.uuid',
                    'internalSquadInbounds.inboundUuid',
                )
                .$if(lastTId !== null, (qb) => qb.where('users.id', '>', lastTId!))
                .where(
                    'internalSquadInbounds.inboundUuid',
                    'in',
                    activeInbounds.map((inbound) => getKyselyUuid(inbound.uuid)),
                )
                .select((eb) => [
                    'users.id',
                    'users.trojanPassword',
                    'users.vlessUuid',
                    'users.ssPassword',
                    sql<
                        string[]
                    >`coalesce(json_agg(DISTINCT ${eb.ref('configProfileInbounds.tag')}), '[]')`.as(
                        'tags',
                    ),
                ])
                .groupBy(['users.id'])
                .orderBy('users.id', 'asc')
                .limit(BATCH_SIZE);

            const startTime = getTime();
            const result = await builder.execute();
            this.logger.log(
                `[getUsersForConfigStream] ${formatExecutionTime(startTime)}, length: ${result.length}`,
            );

            if (result.length < BATCH_SIZE) {
                hasMoreData = false;
            }

            if (result.length > 0) {
                lastTId = result[result.length - 1].id;
                yield result;
            } else {
                break;
            }
        }
    }

    public async deleteManyByUserIds(userIds: bigint[]): Promise<number> {
        const result = await this.prisma.tx.users.deleteMany({
            where: { id: { in: userIds } },
        });

        return result.count;
    }

    public async getMinMaxBatchRange(batchSize = 10_000): Promise<{
        ranges: { min: bigint; max: bigint }[];
    }> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .select((eb) => [eb.fn.min('users.id').as('min'), eb.fn.max('users.id').as('max')])
            .executeTakeFirstOrThrow();

        if (result.min === null || result.max === null) {
            return { ranges: [] };
        }

        const minTId = BigInt(result.min);
        const maxTId = BigInt(result.max);
        const step = BigInt(batchSize);

        const ranges: { min: bigint; max: bigint }[] = [];

        for (let i = minTId; i <= maxTId; i += step) {
            ranges.push({ min: i, max: i + step - 1n });
        }

        return { ranges };
    }

    public async bulkAllExtendExpirationDate(extendDays: number): Promise<number> {
        const { ranges } = await this.getMinMaxBatchRange();
        let totalUpdated = 0;
        for (const batch of ranges) {
            const result = await this.qb.kysely
                .updateTable('users')
                .set({
                    expireAt: sql`expire_at + (${extendDays}::int || ' days')::interval`,
                })
                .where('id', '>=', batch.min)
                .where('id', '<=', batch.max)
                .executeTakeFirst();
            if (result) {
                totalUpdated += Number(result.numUpdatedRows ?? 0n);
            }
        }
        return totalUpdated;
    }

    public async bulkExtendExpirationDateByUserIds(
        userIds: number[],
        extendDays: number,
    ): Promise<number> {
        const result = await this.qb.kysely
            .updateTable('users')
            .set({
                expireAt: sql`expire_at + (${extendDays}::int || ' days')::interval`,
            })
            .where(
                'id',
                'in',
                userIds.map((userId) => BigInt(userId)),
            )
            .executeTakeFirst();

        return Number(result?.numUpdatedRows ?? 0n);
    }

    public async bulkSyncExpiredUsersByUserIds(userIds: number[]): Promise<bigint[]> {
        const result = await this.prisma.tx.users.updateManyAndReturn({
            select: {
                id: true,
            },
            where: {
                id: {
                    in: userIds.map((userId) => BigInt(userId)),
                },
                status: 'EXPIRED',
                OR: [
                    {
                        expireAt: {
                            gt: new Date(),
                        },
                    },
                ],
            },
            data: {
                status: 'ACTIVE',
            },
        });

        return result.map((user) => user.id);
    }

    public async bulkUpdateAllUsersByRange({
        fields,
    }: {
        fields: Partial<BaseUserEntity>;
    }): Promise<number> {
        const { ranges } = await this.getMinMaxBatchRange();

        if (ranges.length === 0) {
            return 0;
        }

        let totalUpdated = 0;
        for (const range of ranges) {
            const result = await this.prisma.tx.users.updateMany({
                where: { id: { gte: range.min, lte: range.max } },
                data: { ...fields, lastTriggeredThreshold: 0 },
            });
            totalUpdated += result.count ?? 0;
        }

        return totalUpdated;
    }

    public async bulkUpdateAllUsers(fields: Partial<BaseUserEntity>): Promise<number> {
        const result = await this.prisma.tx.users.updateMany({
            data: fields,
        });
        return result.count;
    }

    @Transactional()
    public async bulkSyncLimitedUsers(): Promise<number> {
        await this.qb.kysely
            .updateTable('userTraffic')
            .from('users')
            .whereRef('userTraffic.id', '=', 'users.id')
            .set({
                isBaseTrafficLimited: sql<boolean>`("users"."traffic_limit_bytes" > 0 AND "user_traffic"."used_traffic_bytes" >= "users"."traffic_limit_bytes")`,
            })
            .where(
                sql<boolean>`"user_traffic"."is_base_traffic_limited" IS DISTINCT FROM ("users"."traffic_limit_bytes" > 0 AND "user_traffic"."used_traffic_bytes" >= "users"."traffic_limit_bytes")`,
            )
            .execute();

        const res = await this.qb.kysely
            .updateTable('users')
            .set({ status: USERS_STATUS.ACTIVE, updatedAt: new Date() })
            .from('userTraffic')
            .whereRef('userTraffic.id', '=', 'users.id')
            .where('users.status', '=', USERS_STATUS.LIMITED)
            .where(NOT_ALL_LIMITS_EXHAUSTED_SQL)
            .executeTakeFirst();

        return Number(res?.numUpdatedRows ?? 0n);
    }

    public async bulkSyncExpiredUsers(): Promise<number> {
        const result = await this.prisma.tx.users.updateMany({
            where: {
                status: 'EXPIRED',
                OR: [
                    {
                        expireAt: {
                            gt: new Date(),
                        },
                    },
                ],
            },
            data: {
                status: 'ACTIVE',
            },
        });

        return result.count;
    }

    public async getAllTags(): Promise<string[]> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .select('tag')
            .where('tag', 'is not', null)
            .distinct()
            .limit(1000)
            .execute();

        return result.map((user) => user.tag).filter((tag) => tag !== null);
    }

    public async countByStatus(status: TUsersStatus): Promise<number> {
        const result = await this.prisma.tx.users.count({ where: { status } });

        return result;
    }

    public async removeUsersFromInternalSquads(usersIds: bigint[]): Promise<void> {
        await this.qb.kysely
            .deleteFrom('internalSquadMembers')
            .where(
                'userId',
                'in',
                usersIds.map((userId) => userId),
            )
            .execute();
    }

    public async addUsersToInternalSquads(
        usersIds: bigint[],
        internalSquadsUuids: string[],
    ): Promise<void> {
        await this.qb.kysely
            .insertInto('internalSquadMembers')
            .columns(['userId', 'internalSquadUuid'])
            .values(
                usersIds.flatMap((userId) =>
                    internalSquadsUuids.map((internalSquadUuid) => ({
                        userId,
                        internalSquadUuid: getKyselyUuid(internalSquadUuid),
                    })),
                ),
            )
            .execute();
    }

    public async validateUserIds(userIds: number[] | bigint[]): Promise<bigint[]> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .select('id')
            .where(
                'id',
                'in',
                userIds.map((userId) => BigInt(userId)),
            )
            .execute();
        return result.map((user) => user.id);
    }

    public async getUsersByUserIds(userIds: number[]): Promise<UserEntity[]> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
            .selectAll()
            .where(
                'users.id',
                'in',
                userIds.map((userId) => BigInt(userId)),
            )
            .select((eb) => [this.includeActiveInternalSquads(eb), this.includeTrafficLimits(eb)])
            .orderBy('users.id', 'asc')
            .execute();

        return result.map((user) => new UserEntity(user));
    }

    public async addUserToInternalSquads(
        userId: bigint,
        internalSquadUuids: string[],
    ): Promise<boolean> {
        if (internalSquadUuids.length === 0) {
            return true;
        }

        const result = await this.qb.kysely
            .insertInto('internalSquadMembers')
            .columns(['userId', 'internalSquadUuid'])
            .values(
                internalSquadUuids.map((internalSquadUuid) => ({
                    userId,
                    internalSquadUuid: getKyselyUuid(internalSquadUuid),
                })),
            )
            .onConflict((oc) => oc.doNothing())
            .clearReturning()
            .executeTakeFirst();

        return !!result;
    }

    public async removeUserFromInternalSquads(userId: bigint): Promise<void> {
        await this.qb.kysely
            .deleteFrom('internalSquadMembers')
            .where('userId', '=', userId)
            .clearReturning()
            .executeTakeFirst();
    }

    public async getPartialUserByUniqueFields<T extends SelectExpression<DB, 'users'>>(
        dto: Partial<Pick<BaseUserEntity, 'shortUuid' | 'username' | 'id'>>,
        select: T[],
    ) {
        const user = await this.qb.kysely
            .selectFrom('users')
            .select(select)
            .where((eb) => {
                if (dto.id !== undefined) return eb('users.id', '=', dto.id);
                if (dto.username !== undefined) return eb('username', '=', dto.username);
                if (dto.shortUuid !== undefined) return eb('shortUuid', '=', dto.shortUuid);

                throw new Error('findUniqueByCriteria: no criteria provided');
            })
            .executeTakeFirst();

        return user;
    }

    public async getUserTrafficById(id: bigint): Promise<UserTrafficEntity> {
        const result = await this.qb.kysely
            .selectFrom('userTraffic')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirstOrThrow();

        return new UserTrafficEntity(result);
    }

    public async revokeUserSubscription(
        dto: Pick<
            BaseUserEntity,
            | 'id'
            | 'trojanPassword'
            | 'vlessUuid'
            | 'ssPassword'
            | 'subRevokedAt'
            | 'shortUuid'
            | 'updatedAt'
        >,
    ): Promise<boolean> {
        const result = await this.qb.kysely
            .updateTable('users')
            .set({
                subRevokedAt: dto.subRevokedAt,
                trojanPassword: dto.trojanPassword,
                vlessUuid: getKyselyUuid(dto.vlessUuid),
                ssPassword: dto.ssPassword,
                shortUuid: dto.shortUuid,
                updatedAt: dto.updatedAt,
            })
            .where('id', '=', dto.id)
            .executeTakeFirst();

        return !!result;
    }

    public async getUserWithResolvedInbounds(
        id: bigint,
    ): Promise<UserWithResolvedInboundEntity | null> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
            .select((eb) => [
                'users.id',
                'users.trojanPassword',
                'users.vlessUuid',
                'users.ssPassword',
                'userTraffic.isBaseTrafficLimited',
                this.includeTrafficLimitStatuses(eb),
                jsonArrayFrom(
                    eb
                        .selectFrom('internalSquadMembers')
                        .innerJoin(
                            'internalSquads',
                            'internalSquadMembers.internalSquadUuid',
                            'internalSquads.uuid',
                        )
                        .innerJoin(
                            'internalSquadInbounds',
                            'internalSquads.uuid',
                            'internalSquadInbounds.internalSquadUuid',
                        )
                        .innerJoin(
                            'configProfileInbounds',
                            'internalSquadInbounds.inboundUuid',
                            'configProfileInbounds.uuid',
                        )
                        .select([
                            'configProfileInbounds.profileUuid',
                            'configProfileInbounds.uuid',
                            'configProfileInbounds.tag',
                            'configProfileInbounds.type',
                            'configProfileInbounds.network',
                            'configProfileInbounds.security',
                            'configProfileInbounds.port',
                            'configProfileInbounds.rawInbound',
                        ])
                        .whereRef('internalSquadMembers.userId', '=', 'users.id'),
                )
                    .$notNull()
                    .as('inbounds'),
            ])
            .where('users.id', '=', id)
            .executeTakeFirst();

        if (!result) {
            return null;
        }

        return new UserWithResolvedInboundEntity(result);
    }

    public async getUsersWithResolvedInbounds(
        ids: bigint[],
    ): Promise<UserWithResolvedInboundEntity[]> {
        if (ids.length === 0) {
            return [];
        }

        const result = await this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
            .select((eb) => [
                'users.id',
                'users.trojanPassword',
                'users.vlessUuid',
                'users.ssPassword',
                'userTraffic.isBaseTrafficLimited',
                this.includeTrafficLimitStatuses(eb),
                jsonArrayFrom(
                    eb
                        .selectFrom('internalSquadMembers')
                        .innerJoin(
                            'internalSquads',
                            'internalSquadMembers.internalSquadUuid',
                            'internalSquads.uuid',
                        )
                        .innerJoin(
                            'internalSquadInbounds',
                            'internalSquads.uuid',
                            'internalSquadInbounds.internalSquadUuid',
                        )
                        .innerJoin(
                            'configProfileInbounds',
                            'internalSquadInbounds.inboundUuid',
                            'configProfileInbounds.uuid',
                        )
                        .select([
                            'configProfileInbounds.profileUuid',
                            'configProfileInbounds.uuid',
                            'configProfileInbounds.tag',
                            'configProfileInbounds.type',
                            'configProfileInbounds.network',
                            'configProfileInbounds.security',
                            'configProfileInbounds.port',
                            'configProfileInbounds.rawInbound',
                        ])
                        .whereRef('internalSquadMembers.userId', '=', 'users.id'),
                )
                    .$notNull()
                    .as('inbounds'),
            ])
            .where(
                'users.id',
                'in',
                ids.map((id) => id),
            )
            .where('users.status', '=', USERS_STATUS.ACTIVE)
            .execute();

        return result.map((user) => new UserWithResolvedInboundEntity(user));
    }

    public async getUserAccessibleNodes(userId: bigint): Promise<IGetUserAccessibleNodesResponse> {
        const flatResults = await this.qb.kysely
            .selectFrom('nodes as n')
            .innerJoin('configProfiles as cp', 'n.activeConfigProfileUuid', 'cp.uuid')
            .innerJoin('configProfileInbounds as cpi', 'cpi.profileUuid', 'cp.uuid')
            .innerJoin('configProfileInboundsToNodes as cpin', (join) =>
                join
                    .onRef('cpin.configProfileInboundUuid', '=', 'cpi.uuid')
                    .onRef('cpin.nodeUuid', '=', 'n.uuid'),
            )
            .innerJoin('internalSquadInbounds as isi', 'isi.inboundUuid', 'cpi.uuid')
            .innerJoin('internalSquads as sq', 'sq.uuid', 'isi.internalSquadUuid')
            .innerJoin('internalSquadMembers as ism', (join) =>
                join.onRef('ism.internalSquadUuid', '=', 'sq.uuid').on('ism.userId', '=', userId),
            )
            .select([
                'n.uuid as nodeUuid',
                'n.name as nodeName',
                'n.countryCode',
                'cp.uuid as configProfileUuid',
                'cp.name as configProfileName',
                'sq.uuid as squadUuid',
                'sq.name as squadName',
                'cpi.tag as inboundTag',
            ])
            .orderBy('n.viewPosition', 'asc')
            .execute();

        const nodesMap = new Map<string, IGetUserAccessibleNodes>();

        flatResults.forEach((row) => {
            if (!nodesMap.has(row.nodeUuid)) {
                nodesMap.set(row.nodeUuid, {
                    uuid: row.nodeUuid,
                    nodeName: row.nodeName,
                    countryCode: row.countryCode,
                    configProfileUuid: row.configProfileUuid,
                    configProfileName: row.configProfileName,
                    activeSquads: new Map(),
                });
            }

            const node = nodesMap.get(row.nodeUuid);

            if (node) {
                if (!node.activeSquads.has(row.squadUuid)) {
                    node.activeSquads.set(row.squadUuid, {
                        squadName: row.squadName,
                        activeInbounds: [],
                    });
                }

                const squad = node.activeSquads.get(row.squadUuid);

                if (squad) {
                    squad.activeInbounds.push(row.inboundTag);
                }
            }
        });

        const result: IGetUserAccessibleNodesResponse = {
            activeNodes: Array.from(nodesMap.values()).map((node) => ({
                ...node,
                activeSquads: Array.from(node.activeSquads.values()),
            })),
        };

        return result;
    }

    private includeActiveInternalSquads(eb: ExpressionBuilder<DB, 'users'>) {
        return jsonArrayFrom(
            eb
                .selectFrom('internalSquadMembers')
                .innerJoin(
                    'internalSquads',
                    'internalSquads.uuid',
                    'internalSquadMembers.internalSquadUuid',
                )
                .select(['internalSquads.uuid', 'internalSquads.name'])
                .whereRef('internalSquadMembers.userId', '=', 'users.id'),
        ).as('activeInternalSquads');
    }

    private includeTrafficLimits(eb: ExpressionBuilder<DB, 'users'>) {
        return jsonArrayFrom(
            eb
                .selectFrom('userTrafficLimits')
                .innerJoin(
                    'trafficLimitCategories',
                    'trafficLimitCategories.uuid',
                    'userTrafficLimits.categoryUuid',
                )
                .select((utlEb) => [
                    'userTrafficLimits.uuid',
                    'userTrafficLimits.categoryUuid',
                    'trafficLimitCategories.name as categoryName',
                    sql<string>`${utlEb.ref('userTrafficLimits.trafficLimitBytes')}::text`.as(
                        'trafficLimitBytes',
                    ),
                    sql<string>`${utlEb.ref('userTrafficLimits.usedTrafficBytes')}::text`.as(
                        'usedTrafficBytes',
                    ),
                    sql<string>`${utlEb.ref('userTrafficLimits.lifetimeUsedTrafficBytes')}::text`.as(
                        'lifetimeUsedTrafficBytes',
                    ),
                    'userTrafficLimits.trafficLimitStrategy',
                    sql<
                        string | null
                    >`(${utlEb.ref('userTrafficLimits.lastTrafficResetAt')} AT TIME ZONE 'UTC')`.as(
                        'lastTrafficResetAt',
                    ),
                    'userTrafficLimits.lastTriggeredThreshold',
                    'userTrafficLimits.isLimited',
                    sql<string>`(${utlEb.ref('userTrafficLimits.createdAt')} AT TIME ZONE 'UTC')`.as(
                        'createdAt',
                    ),
                    sql<string>`(${utlEb.ref('userTrafficLimits.updatedAt')} AT TIME ZONE 'UTC')`.as(
                        'updatedAt',
                    ),
                ])
                .whereRef('userTrafficLimits.userId', '=', 'users.id')
                .orderBy('userTrafficLimits.createdAt', 'asc'),
        ).as('trafficLimits');
    }

    private includeTrafficLimitStatuses(eb: ExpressionBuilder<DB, 'users'>) {
        return jsonArrayFrom(
            eb
                .selectFrom('userTrafficLimits')
                .select(['userTrafficLimits.categoryUuid', 'userTrafficLimits.isLimited'])
                .whereRef('userTrafficLimits.userId', '=', 'users.id'),
        )
            .$notNull()
            .as('trafficLimitStatuses');
    }

    public async findNotConnectedUsers(startDate: Date, endDate: Date): Promise<UserEntity[]> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .innerJoin('userTraffic', 'userTraffic.id', 'users.id')
            .selectAll()
            .select((eb) => this.includeTrafficLimits(eb))
            .where('status', '=', 'ACTIVE')
            .where('userTraffic.firstConnectedAt', 'is', null)
            .where('userTraffic.onlineAt', 'is', null)
            .where('createdAt', '>=', startDate)
            .where('createdAt', '<', endDate)
            .execute();

        return result.map((value) => new UserEntity(value));
    }

    public async getUserSubpageConfigUuid(shortUuid: string): Promise<string | null> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .where('shortUuid', '=', shortUuid)
            .where('externalSquadUuid', 'is not', null)
            .innerJoin('externalSquads', 'users.externalSquadUuid', 'externalSquads.uuid')
            .select('externalSquads.subpageConfigUuid')
            .executeTakeFirst();

        if (!result || !result.subpageConfigUuid) {
            return null;
        }

        return result.subpageConfigUuid;
    }

    public async getUsersDigestByRange(
        start: Date,
        endExclusive: Date,
    ): Promise<{ createdCount: number; expiredCount: number }> {
        const result = await this.qb.kysely
            .selectFrom('users')
            .select([
                sql<number>`count(*) filter (where created_at >= ${start} and created_at < ${endExclusive})::int`.as(
                    'createdCount',
                ),
                sql<number>`count(*) filter (where expire_at >= ${start} and expire_at < ${endExclusive})::int`.as(
                    'expiredCount',
                ),
            ])
            .executeTakeFirstOrThrow();

        return {
            createdCount: Number(result.createdCount),
            expiredCount: Number(result.expiredCount),
        };
    }

    public async getUsersRecap(): Promise<{ total: number; newUsersThisMonth: number }> {
        const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

        const result = await this.qb.kysely
            .selectFrom('users')
            .select([
                sql<bigint>`count(*)::int`.as('total'),
                sql<bigint>`count(*) filter (where created_at >= ${startOfMonth})::int`.as(
                    'newUsersThisMonth',
                ),
            ])
            .executeTakeFirstOrThrow();

        return {
            total: Number(result.total),
            newUsersThisMonth: Number(result.newUsersThisMonth),
        };
    }
}
