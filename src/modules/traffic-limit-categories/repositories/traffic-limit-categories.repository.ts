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
    }): Promise<TrafficLimitCategoryEntity> {
        const result = await this.prisma.tx.trafficLimitCategories.create({
            data: {
                name: data.name,
                description: data.description,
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
    }): Promise<TrafficLimitCategoryEntity> {
        const updated = await this.prisma.tx.trafficLimitCategories.update({
            where: { uuid: data.uuid },
            data: {
                name: data.name,
                description: data.description,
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

    public async deleteByUUID(uuid: string): Promise<void> {
        await this.prisma.tx.trafficLimitCategories.delete({
            where: { uuid },
        });
    }
}
