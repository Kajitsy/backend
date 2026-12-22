import { Logger } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';

import { fail, ok } from '@common/types';
import { ERRORS } from '@libs/contracts/constants';

import { NodesRepository } from '../../repositories/nodes.repository';
import { GetProfileUuidsByTrafficLimitCategoryQuery } from './get-profile-uuids-by-traffic-limit-category.query';

@QueryHandler(GetProfileUuidsByTrafficLimitCategoryQuery)
export class GetProfileUuidsByTrafficLimitCategoryHandler implements IQueryHandler<GetProfileUuidsByTrafficLimitCategoryQuery> {
    private readonly logger = new Logger(GetProfileUuidsByTrafficLimitCategoryHandler.name);

    constructor(private readonly nodesRepository: NodesRepository) {}

    async execute(query: GetProfileUuidsByTrafficLimitCategoryQuery) {
        try {
            const profileUuids =
                await this.nodesRepository.getProfileUuidsByTrafficLimitCategoryUuid(
                    query.categoryUuid,
                );

            return ok(profileUuids);
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.INTERNAL_SERVER_ERROR);
        }
    }
}
