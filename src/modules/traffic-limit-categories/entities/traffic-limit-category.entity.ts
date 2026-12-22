import type { TResetPeriods } from '@contract/constants';

import { RESET_PERIODS } from '@contract/constants';

function parseUtcDate(value: Date | string): Date {
    if (value instanceof Date) {
        return value;
    }
    return new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
}

export interface ITrafficLimitCategoryTagRuleRaw {
    uuid: string;
    tag: string;
    trafficLimitBytes: bigint | string | number;
    trafficLimitStrategy: TResetPeriods | string;
    createdAt: Date | string;
    updatedAt: Date | string;
}

export class TrafficLimitCategoryTagRuleEntity {
    public readonly uuid: string;
    public readonly tag: string;
    public readonly trafficLimitBytes: bigint;
    public readonly trafficLimitStrategy: TResetPeriods;
    public readonly createdAt: Date;
    public readonly updatedAt: Date;

    constructor(data: ITrafficLimitCategoryTagRuleRaw) {
        this.uuid = data.uuid;
        this.tag = data.tag;
        this.trafficLimitBytes = BigInt(data.trafficLimitBytes ?? 0);
        this.trafficLimitStrategy = (data.trafficLimitStrategy ??
            RESET_PERIODS.NO_RESET) as TResetPeriods;
        this.createdAt = parseUtcDate(data.createdAt);
        this.updatedAt = parseUtcDate(data.updatedAt);
    }
}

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
    public readonly tagRules: TrafficLimitCategoryTagRuleEntity[];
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
                | 'tagRules'
            > & {
                defaultTrafficLimitBytes?: bigint | number | string | null;
                defaultTrafficLimitStrategy?: TResetPeriods | string | null;
                nodesCount?: number | string | bigint | null;
                usersCount?: number | string | bigint | null;
                tagRules?:
                    | (TrafficLimitCategoryTagRuleEntity | ITrafficLimitCategoryTagRuleRaw)[]
                    | null;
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
        this.tagRules = (category.tagRules ?? []).map((rule) =>
            rule instanceof TrafficLimitCategoryTagRuleEntity
                ? rule
                : new TrafficLimitCategoryTagRuleEntity(rule),
        );
    }
}
