import { TResetPeriods } from '@contract/constants';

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
                ? data.lastTrafficResetAt instanceof Date
                    ? data.lastTrafficResetAt
                    : new Date(data.lastTrafficResetAt)
                : null;
        this.lastTriggeredThreshold = Number(data.lastTriggeredThreshold);
        this.isLimited = Boolean(data.isLimited);
        this.createdAt = data.createdAt instanceof Date ? data.createdAt : new Date(data.createdAt);
        this.updatedAt = data.updatedAt instanceof Date ? data.updatedAt : new Date(data.updatedAt);
    }
}
