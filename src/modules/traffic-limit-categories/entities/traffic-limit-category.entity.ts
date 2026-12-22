import type { TResetPeriods } from '@contract/constants';

import { RESET_PERIODS } from '@contract/constants';

export class BaseTrafficLimitCategoryEntity {
    public uuid: string;
    public name: string;
    public description: string | null;

    constructor(category: Partial<BaseTrafficLimitCategoryEntity>) {
        Object.assign(this, category);
        this.description = category.description ?? null;
    }
}

export class TrafficLimitCategoryEntity extends BaseTrafficLimitCategoryEntity {
    public isAutoAssignEnabled: boolean;
    public defaultTrafficLimitBytes: bigint;
    public defaultTrafficLimitStrategy: TResetPeriods;
    public nodesCount: number;
    public usersCount: number;
    public createdAt: Date;
    public updatedAt: Date;

    constructor(
        category: Partial<
            Omit<
                TrafficLimitCategoryEntity,
                | 'defaultTrafficLimitBytes'
                | 'defaultTrafficLimitStrategy'
                | 'nodesCount'
                | 'usersCount'
            > & {
                defaultTrafficLimitBytes?: bigint | number | string | null;
                defaultTrafficLimitStrategy?: TResetPeriods | string | null;
                nodesCount?: number | string | bigint | null;
                usersCount?: number | string | bigint | null;
            }
        >,
    ) {
        super(category);
        Object.assign(this, category);
        this.description = category.description ?? null;
        this.isAutoAssignEnabled = Boolean(category.isAutoAssignEnabled ?? false);
        this.defaultTrafficLimitBytes = BigInt(category.defaultTrafficLimitBytes ?? 0);
        this.defaultTrafficLimitStrategy = (category.defaultTrafficLimitStrategy ??
            RESET_PERIODS.NO_RESET) as TResetPeriods;
        this.nodesCount = Number(category.nodesCount ?? 0);
        this.usersCount = Number(category.usersCount ?? 0);
    }
}
