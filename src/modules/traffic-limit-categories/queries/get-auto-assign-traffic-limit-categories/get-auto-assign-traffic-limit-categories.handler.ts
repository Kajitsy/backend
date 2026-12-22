import { Logger } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';

import { fail, ok } from '@common/types';
import type { TResult } from '@common/types/result.type';
import { ERRORS } from '@libs/contracts/constants';

import { TrafficLimitCategoriesRepository } from '../../repositories/traffic-limit-categories.repository';
import {
    GetAutoAssignTrafficLimitCategoriesQuery,
    type IAutoAssignTrafficLimitCategory,
} from './get-auto-assign-traffic-limit-categories.query';

@QueryHandler(GetAutoAssignTrafficLimitCategoriesQuery)
export class GetAutoAssignTrafficLimitCategoriesHandler implements IQueryHandler<
    GetAutoAssignTrafficLimitCategoriesQuery,
    TResult<IAutoAssignTrafficLimitCategory[]>
> {
    private readonly logger = new Logger(GetAutoAssignTrafficLimitCategoriesHandler.name);

    constructor(
        private readonly trafficLimitCategoriesRepository: TrafficLimitCategoriesRepository,
    ) {}

    async execute(): Promise<TResult<IAutoAssignTrafficLimitCategory[]>> {
        try {
            const categories =
                await this.trafficLimitCategoriesRepository.findAutoAssignCategories();

            return ok(categories);
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.INTERNAL_SERVER_ERROR);
        }
    }
}
