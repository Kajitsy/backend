import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';

import { Injectable, Logger } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';

import { fail, ok, TResult } from '@common/types';
import { ERRORS, EVENTS } from '@libs/contracts/constants';

import { GetProfileUuidsByTrafficLimitCategoryQuery } from '@modules/nodes/queries/get-profile-uuids-by-traffic-limit-category';
import { ReconcileLimitedUsersCommand } from '@modules/users/commands/reconcile-limited-users/reconcile-limited-users.command';

import { NodesQueuesService } from '@queue/_nodes';
import { UsersQueuesService } from '@queue/_users';

import {
    CreateTrafficLimitCategoryBodyDto,
    UpdateTrafficLimitCategoryBodyDto,
} from './dtos/traffic-limit-categories.dtos';
import {
    GetTrafficLimitCategoriesResponseModel,
    TrafficLimitCategoryResponseModel,
} from './models';
import { TrafficLimitCategoriesRepository } from './repositories/traffic-limit-categories.repository';

@Injectable()
export class TrafficLimitCategoriesService {
    private readonly logger = new Logger(TrafficLimitCategoriesService.name);

    constructor(
        private readonly trafficLimitCategoriesRepository: TrafficLimitCategoriesRepository,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly nodesQueuesService: NodesQueuesService,
        private readonly usersQueuesService: UsersQueuesService,
    ) {}

    public async getAllCategories(): Promise<TResult<GetTrafficLimitCategoriesResponseModel>> {
        try {
            const categories = await this.trafficLimitCategoriesRepository.getAllCategories();

            return ok(new GetTrafficLimitCategoriesResponseModel(categories, categories.length));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ALL_TRAFFIC_LIMIT_CATEGORIES_ERROR);
        }
    }

    public async getCategoryByUuid(
        uuid: string,
    ): Promise<TResult<TrafficLimitCategoryResponseModel>> {
        try {
            const category = await this.trafficLimitCategoriesRepository.findByUUID(uuid);

            if (!category) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NOT_FOUND);
            }

            return ok(new TrafficLimitCategoryResponseModel(category));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_TRAFFIC_LIMIT_CATEGORY_BY_UUID_ERROR);
        }
    }

    public async createCategory(
        dto: CreateTrafficLimitCategoryBodyDto,
    ): Promise<TResult<TrafficLimitCategoryResponseModel>> {
        try {
            const category = await this.trafficLimitCategoriesRepository.create({
                name: dto.name.trim(),
                description: dto.description ?? null,
            });

            return ok(new TrafficLimitCategoryResponseModel(category));
        } catch (error) {
            this.logger.error(error);

            if (this.isNameConflict(error)) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NAME_ALREADY_EXISTS);
            }

            return fail(ERRORS.CREATE_TRAFFIC_LIMIT_CATEGORY_ERROR);
        }
    }

    public async updateCategory(
        dto: UpdateTrafficLimitCategoryBodyDto,
    ): Promise<TResult<TrafficLimitCategoryResponseModel>> {
        try {
            const category = await this.trafficLimitCategoriesRepository.findByUUID(dto.uuid);

            if (!category) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NOT_FOUND);
            }

            const updatedCategory = await this.trafficLimitCategoriesRepository.update({
                uuid: category.uuid,
                name: dto.name?.trim(),
                description: dto.description,
            });

            return ok(new TrafficLimitCategoryResponseModel(updatedCategory));
        } catch (error) {
            this.logger.error(error);

            if (this.isNameConflict(error)) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NAME_ALREADY_EXISTS);
            }

            return fail(ERRORS.UPDATE_TRAFFIC_LIMIT_CATEGORY_ERROR);
        }
    }

    public async deleteCategory(uuid: string): Promise<TResult<boolean>> {
        try {
            const category = await this.trafficLimitCategoriesRepository.findByUUID(uuid);

            if (!category) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NOT_FOUND);
            }

            const profileUuidsResult = await this.queryBus.execute(
                new GetProfileUuidsByTrafficLimitCategoryQuery(category.uuid),
            );

            const affectedLimitedUserIds =
                await this.trafficLimitCategoriesRepository.getAffectedLimitedUserIdsByCategoryUuid(
                    category.uuid,
                );

            await this.trafficLimitCategoriesRepository.deleteByUUID(category.uuid);

            let restartedAllNodes = false;

            if (affectedLimitedUserIds.length > 0) {
                const reconcileResult = await this.commandBus.execute(
                    new ReconcileLimitedUsersCommand(affectedLimitedUserIds),
                );

                if (reconcileResult.isOk && reconcileResult.response.length > 0) {
                    const reactivatedUserIds = reconcileResult.response;

                    if (reactivatedUserIds.length >= 10_000) {
                        this.logger.log(
                            `Deleting category ${category.uuid} reactivated ${reactivatedUserIds.length} users (>= 10,000), restarting all nodes.`,
                        );

                        await this.nodesQueuesService.startAllNodes({
                            emitter: 'deleteTrafficLimitCategory',
                        });
                        restartedAllNodes = true;
                    } else {
                        await this.usersQueuesService.fireUserEventBulk({
                            users: reactivatedUserIds.map((id: bigint) => ({ id })),
                            userEvent: EVENTS.USER.ENABLED,
                        });
                    }
                } else if (!reconcileResult.isOk) {
                    this.logger.error(
                        `Failed to reconcile limited users after deleting category ${category.uuid}: ${reconcileResult.message}`,
                    );
                }
            }

            if (!restartedAllNodes && profileUuidsResult.isOk) {
                for (const profileUuid of profileUuidsResult.response) {
                    await this.nodesQueuesService.startAllNodesByProfile({
                        profileUuid,
                        emitter: 'deleteTrafficLimitCategory',
                    });
                }
            }

            return ok(true);
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.DELETE_TRAFFIC_LIMIT_CATEGORY_ERROR);
        }
    }

    private isNameConflict(error: unknown): boolean {
        if (
            error instanceof PrismaClientKnownRequestError &&
            error.code === 'P2002' &&
            error.meta?.modelName === 'TrafficLimitCategories' &&
            Array.isArray(error.meta.target)
        ) {
            return (error.meta.target as string[]).includes('name');
        }

        return false;
    }
}
