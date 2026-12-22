import { Command } from '@nestjs/cqrs';

import { TResult } from '@common/types';

export class ReconcileLimitedUsersCommand extends Command<TResult<bigint[]>> {
    constructor(public readonly userIds: bigint[]) {
        super();
    }
}
