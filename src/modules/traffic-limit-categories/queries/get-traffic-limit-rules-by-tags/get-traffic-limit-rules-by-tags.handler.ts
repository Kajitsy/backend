import { Logger } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';

import { fail, ok } from '@common/types';
import type { TResult } from '@common/types/result.type';
import { ERRORS } from '@libs/contracts/constants';

import { TrafficLimitCategoriesRepository } from '../../repositories/traffic-limit-categories.repository';
import {
    GetTrafficLimitRulesByTagsQuery,
    type ITrafficLimitTagRuleMatch,
} from './get-traffic-limit-rules-by-tags.query';

@QueryHandler(GetTrafficLimitRulesByTagsQuery)
export class GetTrafficLimitRulesByTagsHandler implements IQueryHandler<
    GetTrafficLimitRulesByTagsQuery,
    TResult<ITrafficLimitTagRuleMatch[]>
> {
    private readonly logger = new Logger(GetTrafficLimitRulesByTagsHandler.name);

    constructor(
        private readonly trafficLimitCategoriesRepository: TrafficLimitCategoriesRepository,
    ) {}

    async execute(
        query: GetTrafficLimitRulesByTagsQuery,
    ): Promise<TResult<ITrafficLimitTagRuleMatch[]>> {
        try {
            if (query.tags.length === 0) {
                return ok([]);
            }

            const rules = await this.trafficLimitCategoriesRepository.findTagRulesByTags(
                query.tags,
            );

            return ok(rules);
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.INTERNAL_SERVER_ERROR);
        }
    }
}
