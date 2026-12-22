import type { TResetPeriods } from '@contract/constants';

import { Query } from '@nestjs/cqrs';

import type { TResult } from '@common/types/result.type';

export interface ITrafficLimitTagRuleMatch {
    categoryUuid: string;
    tag: string;
    trafficLimitBytes: bigint;
    trafficLimitStrategy: TResetPeriods;
}

export class GetTrafficLimitRulesByTagsQuery extends Query<TResult<ITrafficLimitTagRuleMatch[]>> {
    constructor(public readonly tags: string[]) {
        super();
    }
}
