import { ERRORS } from '@contract/constants';

import { Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { fail, ok, TResult } from '@common/types';

import { UsersRepository } from '../../repositories/users.repository';
import { BatchResetUserTrafficCommand } from './batch-reset-user-traffic.command';

@CommandHandler(BatchResetUserTrafficCommand)
export class BatchResetUserTrafficHandler implements ICommandHandler<
    BatchResetUserTrafficCommand,
    TResult<bigint[]>
> {
    public readonly logger = new Logger(BatchResetUserTrafficHandler.name);

    constructor(private readonly usersRepository: UsersRepository) {}

    async execute(command: BatchResetUserTrafficCommand): Promise<TResult<bigint[]>> {
        try {
            const restoredActiveUserIds = await this.usersRepository.resetUserTraffic(
                command.strategy,
            );

            return ok(restoredActiveUserIds);
        } catch (error: unknown) {
            this.logger.error(error);
            return fail(ERRORS.RESET_USER_TRAFFIC_ERROR);
        }
    }
}
