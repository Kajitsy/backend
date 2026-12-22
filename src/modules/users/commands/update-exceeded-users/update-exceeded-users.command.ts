import type { IUpdateExceededTrafficUsersResult } from '../../repositories/users.repository';

import { Command } from '@nestjs/cqrs';

import { TResult } from '@common/types';

export type { IUpdateExceededTrafficUsersResult };

export class UpdateExceededTrafficUsersCommand extends Command<
    TResult<IUpdateExceededTrafficUsersResult>
> {
    constructor() {
        super();
    }
}
