import type { TResetPeriods } from '@contract/constants';

function parseUtcDate(value: Date | string): Date {
    if (value instanceof Date) {
        return value;
    }
    return new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
}

export interface IUserTrafficLimitRaw {
    uuid: string;
    categoryUuid: string;
    categoryName: string;
    trafficLimitBytes: bigint | string | number;
    usedTrafficBytes: bigint | string | number;
    lifetimeUsedTrafficBytes: bigint | string | number;
    trafficLimitStrategy: TResetPeriods;
    lastTrafficResetAt: Date | string | null;
    lastTriggeredThreshold: number;
    isLimited: boolean;
    createdAt: Date | string;
    updatedAt: Date | string;
}

export class UserTrafficLimitEntity {
    public readonly uuid: string;
    public readonly categoryUuid: string;
    public readonly categoryName: string;
    public readonly trafficLimitBytes: bigint;
    public readonly usedTrafficBytes: bigint;
    public readonly lifetimeUsedTrafficBytes: bigint;
    public readonly trafficLimitStrategy: TResetPeriods;
    public readonly lastTrafficResetAt: Date | null;
    public readonly lastTriggeredThreshold: number;
    public readonly isLimited: boolean;
    public readonly createdAt: Date;
    public readonly updatedAt: Date;

    constructor(data: IUserTrafficLimitRaw) {
        this.uuid = data.uuid;
        this.categoryUuid = data.categoryUuid;
        this.categoryName = data.categoryName;
        this.trafficLimitBytes = BigInt(data.trafficLimitBytes);
        this.usedTrafficBytes = BigInt(data.usedTrafficBytes);
        this.lifetimeUsedTrafficBytes = BigInt(data.lifetimeUsedTrafficBytes);
        this.trafficLimitStrategy = data.trafficLimitStrategy;
        this.lastTrafficResetAt =
            data.lastTrafficResetAt !== null && data.lastTrafficResetAt !== undefined
                ? parseUtcDate(data.lastTrafficResetAt)
                : null;
        this.lastTriggeredThreshold = Number(data.lastTriggeredThreshold);
        this.isLimited = Boolean(data.isLimited);
        this.createdAt = parseUtcDate(data.createdAt);
        this.updatedAt = parseUtcDate(data.updatedAt);
    }
}
