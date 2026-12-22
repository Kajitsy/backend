import { Command } from '@nestjs/cqrs';

import { TResult } from '@common/types';
import { TResetPeriods } from '@libs/contracts/constants';

export class BatchResetUserTrafficCommand extends Command<TResult<bigint[]>> {
    constructor(public readonly strategy: TResetPeriods) {
        super();
    }
}
