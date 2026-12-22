import type { TResetPeriods } from '@contract/constants';

import { TrafficLimitCategoryEntity } from '../entities/traffic-limit-category.entity';

export class TrafficLimitCategoryResponseModel {
    public readonly uuid: string;
    public readonly name: string;
    public readonly description: string | null;
    public readonly isAutoAssignEnabled: boolean;
    public readonly defaultTrafficLimitBytes: number;
    public readonly defaultTrafficLimitStrategy: TResetPeriods;
    public readonly nodesCount: number;
    public readonly usersCount: number;
    public readonly createdAt: Date;
    public readonly updatedAt: Date;

    constructor(entity: TrafficLimitCategoryEntity) {
        this.uuid = entity.uuid;
        this.name = entity.name;
        this.description = entity.description ?? null;
        this.isAutoAssignEnabled = entity.isAutoAssignEnabled;
        this.defaultTrafficLimitBytes = Number(entity.defaultTrafficLimitBytes);
        this.defaultTrafficLimitStrategy = entity.defaultTrafficLimitStrategy;
        this.nodesCount = entity.nodesCount;
        this.usersCount = entity.usersCount;
        this.createdAt = entity.createdAt;
        this.updatedAt = entity.updatedAt;
    }
}

export class GetTrafficLimitCategoriesResponseModel {
    public readonly total: number;
    public readonly trafficLimitCategories: TrafficLimitCategoryResponseModel[];

    constructor(entities: TrafficLimitCategoryEntity[], total: number) {
        this.total = total;
        this.trafficLimitCategories = entities.map(
            (category) => new TrafficLimitCategoryResponseModel(category),
        );
    }
}
