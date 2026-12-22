import type { TResetPeriods } from '@contract/constants';

import { Query } from '@nestjs/cqrs';

import type { TResult } from '@common/types/result.type';

export interface IAutoAssignTrafficLimitCategory {
    uuid: string;
    defaultTrafficLimitBytes: bigint;
    defaultTrafficLimitStrategy: TResetPeriods;
}

export class GetAutoAssignTrafficLimitCategoriesQuery extends Query<
    TResult<IAutoAssignTrafficLimitCategory[]>
> {
    constructor() {
        super();
    }
}
