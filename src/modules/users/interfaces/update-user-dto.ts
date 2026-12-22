import { TResetPeriods } from '@contract/constants';

import { BaseUserEntity } from '../entities/base-users.entity';

export interface IUserTrafficLimitInput {
    categoryUuid: string;
    trafficLimitBytes: bigint;
    trafficLimitStrategy: TResetPeriods;
}

export interface IUpdateUserDto extends Partial<BaseUserEntity> {
    id: bigint;
    activeInternalSquads?: string[];
    trafficLimits?: IUserTrafficLimitInput[];
    isBaseTrafficLimited?: boolean;
}
