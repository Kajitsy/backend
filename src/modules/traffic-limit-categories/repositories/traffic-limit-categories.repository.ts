import type { IAutoAssignTrafficLimitCategory } from '../queries/get-auto-assign-traffic-limit-categories';
import type { ITrafficLimitTagRuleMatch } from '../queries/get-traffic-limit-rules-by-tags';
import type { TResetPeriods } from '@contract/constants';
import type { ExpressionBuilder } from 'kysely';
import type { DB } from 'prisma/generated/types';

import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { sql } from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/postgres';

import { Injectable } from '@nestjs/common';

import { TxKyselyService } from '@common/database';
import { getKyselyUuid } from '@common/helpers/kysely/get-kysely-uuid';
import { USERS_STATUS } from '@libs/contracts/constants';

import { TrafficLimitCategoryEntity } from '../entities/traffic-limit-category.entity';

export interface ITrafficLimitCategoryTagRuleInput {
    tag: string;
    trafficLimitBytes: bigint;
    trafficLimitStrategy: TResetPeriods;
}

@Injectable()
export class TrafficLimitCategoriesRepository {
    constructor(
        private readonly prisma: TransactionHost<TransactionalAdapterPrisma>,
        private readonly qb: TxKyselyService,
    ) {}

    private includeTagRules(eb: ExpressionBuilder<DB, 'trafficLimitCategories'>) {
        return jsonArrayFrom(
            eb
                .selectFrom('trafficLimitCategoryTagRules')
                .select((trEb) => [
                    'trafficLimitCategoryTagRules.uuid',
                    'trafficLimitCategoryTagRules.tag',
                    sql<string>`${trEb.ref('trafficLimitCategoryTagRules.trafficLimitBytes')}::text`.as(
                        'trafficLimitBytes',
                    ),
                    'trafficLimitCategoryTagRules.trafficLimitStrategy',
                    sql<string>`(${trEb.ref('trafficLimitCategoryTagRules.createdAt')} AT TIME ZONE 'UTC')`.as(
                        'createdAt',
                    ),
                    sql<string>`(${trEb.ref('trafficLimitCategoryTagRules.updatedAt')} AT TIME ZONE 'UTC')`.as(
                        'updatedAt',
                    ),
                ])
                .whereRef(
                    'trafficLimitCategoryTagRules.categoryUuid',
                    '=',
                    'trafficLimitCategories.uuid',
                )
                .orderBy('trafficLimitCategoryTagRules.tag', 'asc'),
        ).as('tagRules');
    }

    public async getAllCategories(): Promise<TrafficLimitCategoryEntity[]> {
        const result = await this.qb.kysely
            .selectFrom('trafficLimitCategories')
            .select((eb) => [
                'trafficLimitCategories.uuid',
                'trafficLimitCategories.name',
                'trafficLimitCategories.description',
                'trafficLimitCategories.isAutoAssignEnabled',
                'trafficLimitCategories.defaultTrafficLimitBytes',
                'trafficLimitCategories.defaultTrafficLimitStrategy',
                'trafficLimitCategories.createdAt',
                'trafficLimitCategories.updatedAt',
                eb
                    .selectFrom('nodes')
                    .select((subEb) => subEb.fn.count('nodes.uuid').as('count'))
                    .whereRef('nodes.trafficLimitCategoryUuid', '=', 'trafficLimitCategories.uuid')
                    .as('nodesCount'),
                eb
                    .selectFrom('userTrafficLimits')
                    .select((subEb) => subEb.fn.count('userTrafficLimits.uuid').as('count'))
                    .whereRef('userTrafficLimits.categoryUuid', '=', 'trafficLimitCategories.uuid')
                    .as('usersCount'),
                this.includeTagRules(eb),
            ])
            .orderBy('trafficLimitCategories.createdAt', 'asc')
            .execute();

        return result.map((item) => new TrafficLimitCategoryEntity(item));
    }

    public async findByUUID(uuid: string): Promise<TrafficLimitCategoryEntity | null> {
        const result = await this.qb.kysely
            .selectFrom('trafficLimitCategories')
            .where('trafficLimitCategories.uuid', '=', getKyselyUuid(uuid))
            .select((eb) => [
                'trafficLimitCategories.uuid',
                'trafficLimitCategories.name',
                'trafficLimitCategories.description',
                'trafficLimitCategories.isAutoAssignEnabled',
                'trafficLimitCategories.defaultTrafficLimitBytes',
                'trafficLimitCategories.defaultTrafficLimitStrategy',
                'trafficLimitCategories.createdAt',
                'trafficLimitCategories.updatedAt',
                eb
                    .selectFrom('nodes')
                    .select((subEb) => subEb.fn.count('nodes.uuid').as('count'))
                    .whereRef('nodes.trafficLimitCategoryUuid', '=', 'trafficLimitCategories.uuid')
                    .as('nodesCount'),
                eb
                    .selectFrom('userTrafficLimits')
                    .select((subEb) => subEb.fn.count('userTrafficLimits.uuid').as('count'))
                    .whereRef('userTrafficLimits.categoryUuid', '=', 'trafficLimitCategories.uuid')
                    .as('usersCount'),
                this.includeTagRules(eb),
            ])
            .executeTakeFirst();

        if (!result) {
            return null;
        }

        return new TrafficLimitCategoryEntity(result);
    }

    public async findAutoAssignCategories(): Promise<IAutoAssignTrafficLimitCategory[]> {
        const result = await this.qb.kysely
            .selectFrom('trafficLimitCategories')
            .select([
                'trafficLimitCategories.uuid',
                'trafficLimitCategories.defaultTrafficLimitBytes',
                'trafficLimitCategories.defaultTrafficLimitStrategy',
            ])
            .where('trafficLimitCategories.isAutoAssignEnabled', '=', true)
            .orderBy('trafficLimitCategories.createdAt', 'asc')
            .execute();

        return result.map((item) => ({
            uuid: item.uuid,
            defaultTrafficLimitBytes: BigInt(item.defaultTrafficLimitBytes),
            defaultTrafficLimitStrategy: item.defaultTrafficLimitStrategy,
        }));
    }

    public async findTagRulesByTags(tags: string[]): Promise<ITrafficLimitTagRuleMatch[]> {
        const uniqueTags = [...new Set(tags)];

        if (uniqueTags.length === 0) {
            return [];
        }

        const result = await this.qb.kysely
            .selectFrom('trafficLimitCategoryTagRules')
            .select([
                'trafficLimitCategoryTagRules.categoryUuid',
                'trafficLimitCategoryTagRules.tag',
                'trafficLimitCategoryTagRules.trafficLimitBytes',
                'trafficLimitCategoryTagRules.trafficLimitStrategy',
            ])
            .where('trafficLimitCategoryTagRules.tag', 'in', uniqueTags)
            .execute();

        return result.map((item) => ({
            categoryUuid: item.categoryUuid,
            tag: item.tag,
            trafficLimitBytes: BigInt(item.trafficLimitBytes),
            trafficLimitStrategy: item.trafficLimitStrategy,
        }));
    }

    public async getAffectedLimitedUserIdsByCategoryUuid(categoryUuid: string): Promise<bigint[]> {
        const result = await this.qb.kysely
            .selectFrom('userTrafficLimits')
            .innerJoin('users', 'users.id', 'userTrafficLimits.userId')
            .select('userTrafficLimits.userId')
            .distinct()
            .where('userTrafficLimits.categoryUuid', '=', getKyselyUuid(categoryUuid))
            .where('users.status', '=', USERS_STATUS.LIMITED)
            .execute();

        return result.map((row) => BigInt(row.userId));
    }

    public async create(data: {
        name: string;
        description: string | null;
        isAutoAssignEnabled: boolean;
        defaultTrafficLimitBytes: bigint;
        defaultTrafficLimitStrategy: TResetPeriods;
        tagRules: ITrafficLimitCategoryTagRuleInput[];
    }): Promise<TrafficLimitCategoryEntity> {
        const result = await this.prisma.tx.trafficLimitCategories.create({
            data: {
                name: data.name,
                description: data.description,
                isAutoAssignEnabled: data.isAutoAssignEnabled,
                defaultTrafficLimitBytes: data.defaultTrafficLimitBytes,
                defaultTrafficLimitStrategy: data.defaultTrafficLimitStrategy,
                ...(data.tagRules.length > 0
                    ? {
                          tagRules: {
                              createMany: {
                                  data: data.tagRules.map((rule) => ({
                                      tag: rule.tag,
                                      trafficLimitBytes: rule.trafficLimitBytes,
                                      trafficLimitStrategy: rule.trafficLimitStrategy,
                                  })),
                              },
                          },
                      }
                    : {}),
            },
            include: {
                tagRules: {
                    orderBy: { tag: 'asc' },
                },
            },
        });

        return new TrafficLimitCategoryEntity({
            ...result,
            nodesCount: 0,
            usersCount: 0,
        });
    }

    public async update(data: {
        uuid: string;
        name?: string;
        description?: string | null;
        isAutoAssignEnabled?: boolean;
        defaultTrafficLimitBytes?: bigint;
        defaultTrafficLimitStrategy?: TResetPeriods;
        tagRules?: ITrafficLimitCategoryTagRuleInput[];
    }): Promise<TrafficLimitCategoryEntity> {
        const updated = await this.prisma.tx.trafficLimitCategories.update({
            where: { uuid: data.uuid },
            data: {
                name: data.name,
                description: data.description,
                isAutoAssignEnabled: data.isAutoAssignEnabled,
                defaultTrafficLimitBytes: data.defaultTrafficLimitBytes,
                defaultTrafficLimitStrategy: data.defaultTrafficLimitStrategy,
            },
        });

        if (data.tagRules !== undefined) {
            const incomingTags = data.tagRules.map((rule) => rule.tag);

            await this.prisma.tx.trafficLimitCategoryTagRules.deleteMany({
                where: {
                    categoryUuid: data.uuid,
                    ...(incomingTags.length > 0 ? { tag: { notIn: incomingTags } } : {}),
                },
            });

            for (const rule of data.tagRules) {
                await this.prisma.tx.trafficLimitCategoryTagRules.upsert({
                    where: {
                        categoryUuid_tag: {
                            categoryUuid: data.uuid,
                            tag: rule.tag,
                        },
                    },
                    update: {
                        trafficLimitBytes: rule.trafficLimitBytes,
                        trafficLimitStrategy: rule.trafficLimitStrategy,
                    },
                    create: {
                        categoryUuid: data.uuid,
                        tag: rule.tag,
                        trafficLimitBytes: rule.trafficLimitBytes,
                        trafficLimitStrategy: rule.trafficLimitStrategy,
                    },
                });
            }
        }

        const withCounts = await this.findByUUID(updated.uuid);

        return (
            withCounts ??
            new TrafficLimitCategoryEntity({
                ...updated,
                nodesCount: 0,
                usersCount: 0,
            })
        );
    }

    public async applyCategoryToExistingUsers(
        categoryUuid: string,
        options: {
            isAutoAssignEnabled: boolean;
            defaultTrafficLimitBytes: bigint;
            defaultTrafficLimitStrategy: TResetPeriods;
            tagRules: ITrafficLimitCategoryTagRuleInput[];
        },
    ): Promise<void> {
        if (options.tagRules.length > 0) {
            await this.prisma.tx.$executeRaw`
                INSERT INTO "user_traffic_limits" ("user_id", "category_uuid", "traffic_limit_bytes", "traffic_limit_strategy")
                SELECT u."id", r."category_uuid", r."traffic_limit_bytes", r."traffic_limit_strategy"
                FROM "traffic_limit_category_tag_rules" r
                INNER JOIN "users" u ON u."tag" = r."tag"
                WHERE r."category_uuid" = ${categoryUuid}::uuid
                ON CONFLICT ("user_id", "category_uuid") DO UPDATE SET
                    "traffic_limit_bytes" = EXCLUDED."traffic_limit_bytes",
                    "traffic_limit_strategy" = EXCLUDED."traffic_limit_strategy",
                    "is_limited" = (EXCLUDED."traffic_limit_bytes" > 0 AND "user_traffic_limits"."used_traffic_bytes" >= EXCLUDED."traffic_limit_bytes"),
                    "last_triggered_threshold" = CASE
                        WHEN "user_traffic_limits"."traffic_limit_bytes" <> EXCLUDED."traffic_limit_bytes" THEN 0
                        ELSE "user_traffic_limits"."last_triggered_threshold"
                    END,
                    "updated_at" = NOW()
            `;
        }

        if (options.isAutoAssignEnabled) {
            await this.prisma.tx.$executeRaw`
                INSERT INTO "user_traffic_limits" ("user_id", "category_uuid", "traffic_limit_bytes", "traffic_limit_strategy")
                SELECT u."id", ${categoryUuid}::uuid, ${options.defaultTrafficLimitBytes}::bigint, ${options.defaultTrafficLimitStrategy}
                FROM "users" u
                ON CONFLICT ("user_id", "category_uuid") DO NOTHING
            `;
        }
    }

    public async deleteByUUID(uuid: string): Promise<void> {
        await this.prisma.tx.trafficLimitCategories.delete({
            where: { uuid },
        });
    }
}
