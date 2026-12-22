import { Query } from '@nestjs/cqrs';

import { TResult } from '@common/types';

export class GetProfileUuidsByTrafficLimitCategoryQuery extends Query<TResult<string[]>> {
    constructor(public readonly categoryUuid: string) {
        super();
    }
}
