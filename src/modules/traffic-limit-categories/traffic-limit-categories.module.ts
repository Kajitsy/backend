import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { GetAutoAssignTrafficLimitCategoriesHandler } from './queries/get-auto-assign-traffic-limit-categories';
import { TrafficLimitCategoriesRepository } from './repositories/traffic-limit-categories.repository';
import { TrafficLimitCategoriesController } from './traffic-limit-categories.controller';
import { TrafficLimitCategoriesService } from './traffic-limit-categories.service';

@Module({
    imports: [CqrsModule],
    controllers: [TrafficLimitCategoriesController],
    providers: [
        TrafficLimitCategoriesService,
        TrafficLimitCategoriesRepository,
        GetAutoAssignTrafficLimitCategoriesHandler,
    ],
    exports: [TrafficLimitCategoriesRepository],
})
export class TrafficLimitCategoriesModule {}
