import { ERRORS } from '@contract/constants';

import { Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { fail, ok, TResult } from '@common/types';

import { UsersRepository } from '../../repositories/users.repository';
import { ReconcileLimitedUsersCommand } from './reconcile-limited-users.command';

@CommandHandler(ReconcileLimitedUsersCommand)
export class ReconcileLimitedUsersHandler implements ICommandHandler<
    ReconcileLimitedUsersCommand,
    TResult<bigint[]>
> {
    public readonly logger = new Logger(ReconcileLimitedUsersHandler.name);

    constructor(private readonly usersRepository: UsersRepository) {}

    async execute(command: ReconcileLimitedUsersCommand): Promise<TResult<bigint[]>> {
        try {
            const reactivatedIds = await this.usersRepository.reconcileLimitedUsersByIds(
                command.userIds,
            );

            return ok(reactivatedIds);
        } catch (error: unknown) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_USER_ERROR);
        }
    }
}
