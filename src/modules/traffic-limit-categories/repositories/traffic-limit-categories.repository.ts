import type { IAutoAssignTrafficLimitCategory } from '../queries/get-auto-assign-traffic-limit-categories';
import type { TResetPeriods } from '@contract/constants';

import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';

import { Injectable } from '@nestjs/common';

import { TxKyselyService } from '@common/database';
import { getKyselyUuid } from '@common/helpers/kysely/get-kysely-uuid';
import { USERS_STATUS } from '@libs/contracts/constants';

import { TrafficLimitCategoryEntity } from '../entities/traffic-limit-category.entity';

@Injectable()
export class TrafficLimitCategoriesRepository {
    constructor(
        private readonly prisma: TransactionHost<TransactionalAdapterPrisma>,
        private readonly qb: TxKyselyService,
    ) {}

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
    }): Promise<TrafficLimitCategoryEntity> {
        const result = await this.prisma.tx.trafficLimitCategories.create({
            data: {
                name: data.name,
                description: data.description,
                isAutoAssignEnabled: data.isAutoAssignEnabled,
                defaultTrafficLimitBytes: data.defaultTrafficLimitBytes,
                defaultTrafficLimitStrategy: data.defaultTrafficLimitStrategy,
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
        defaultTrafficLimitBytes: bigint,
        defaultTrafficLimitStrategy: TResetPeriods,
    ): Promise<void> {
        await this.prisma.tx.$executeRaw`
            INSERT INTO "user_traffic_limits" ("user_id", "category_uuid", "traffic_limit_bytes", "traffic_limit_strategy")
            SELECT u."id", ${categoryUuid}::uuid, ${defaultTrafficLimitBytes}::bigint, ${defaultTrafficLimitStrategy}
            FROM "users" u
            ON CONFLICT ("user_id", "category_uuid") DO NOTHING
        `;
    }

    public async deleteByUUID(uuid: string): Promise<void> {
        await this.prisma.tx.trafficLimitCategories.delete({
            where: { uuid },
        });
    }
}
