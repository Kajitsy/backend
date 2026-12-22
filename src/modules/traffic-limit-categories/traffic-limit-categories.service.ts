import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';

import { Injectable, Logger } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';

import { fail, ok, TResult } from '@common/types';
import { ERRORS, EVENTS, RESET_PERIODS } from '@libs/contracts/constants';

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
import {
    TrafficLimitCategoriesRepository,
    type ITrafficLimitCategoryTagRuleInput,
} from './repositories/traffic-limit-categories.repository';

@Injectable()
export class TrafficLimitCategoriesService {
    private readonly logger = new Logger(TrafficLimitCategoriesService.name);

    constructor(
        private readonly trafficLimitCategoriesRepository: TrafficLimitCategoriesRepository,
        private readonly txHost: TransactionHost<TransactionalAdapterPrisma>,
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
            const category = await this.txHost.withTransaction(async () => {
                const tagRules: ITrafficLimitCategoryTagRuleInput[] = (dto.tagRules ?? []).map(
                    (rule) => ({
                        tag: rule.tag,
                        trafficLimitBytes: BigInt(rule.trafficLimitBytes),
                        trafficLimitStrategy: rule.trafficLimitStrategy ?? RESET_PERIODS.NO_RESET,
                    }),
                );

                const created = await this.trafficLimitCategoriesRepository.create({
                    name: dto.name.trim(),
                    description: dto.description ?? null,
                    isAutoAssignEnabled: dto.isAutoAssignEnabled ?? false,
                    defaultTrafficLimitBytes: BigInt(dto.defaultTrafficLimitBytes ?? 0),
                    defaultTrafficLimitStrategy:
                        dto.defaultTrafficLimitStrategy ?? RESET_PERIODS.NO_RESET,
                    tagRules,
                });

                if (
                    !dto.applyToExistingUsers ||
                    (!created.isAutoAssignEnabled && tagRules.length === 0)
                ) {
                    return created;
                }

                await this.trafficLimitCategoriesRepository.applyCategoryToExistingUsers(
                    created.uuid,
                    {
                        isAutoAssignEnabled: created.isAutoAssignEnabled,
                        defaultTrafficLimitBytes: created.defaultTrafficLimitBytes,
                        defaultTrafficLimitStrategy: created.defaultTrafficLimitStrategy,
                        tagRules,
                    },
                );

                return (
                    (await this.trafficLimitCategoriesRepository.findByUUID(created.uuid)) ??
                    created
                );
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
            const txResult = await this.txHost.withTransaction(async () => {
                const category = await this.trafficLimitCategoriesRepository.findByUUID(dto.uuid);

                if (!category) {
                    return { notFound: true as const };
                }

                const tagRules: ITrafficLimitCategoryTagRuleInput[] | undefined =
                    dto.tagRules !== undefined
                        ? dto.tagRules.map((rule) => ({
                              tag: rule.tag,
                              trafficLimitBytes: BigInt(rule.trafficLimitBytes),
                              trafficLimitStrategy:
                                  rule.trafficLimitStrategy ?? RESET_PERIODS.NO_RESET,
                          }))
                        : undefined;

                const updated = await this.trafficLimitCategoriesRepository.update({
                    uuid: category.uuid,
                    name: dto.name?.trim(),
                    description: dto.description,
                    isAutoAssignEnabled: dto.isAutoAssignEnabled,
                    defaultTrafficLimitBytes:
                        dto.defaultTrafficLimitBytes !== undefined
                            ? BigInt(dto.defaultTrafficLimitBytes)
                            : undefined,
                    defaultTrafficLimitStrategy: dto.defaultTrafficLimitStrategy,
                    tagRules,
                });

                if (
                    !dto.applyToExistingUsers ||
                    (!updated.isAutoAssignEnabled && updated.tagRules.length === 0)
                ) {
                    return {
                        notFound: false as const,
                        category: updated,
                        profileUuids: [] as string[],
                        reactivatedUserIds: [] as bigint[],
                    };
                }

                await this.trafficLimitCategoriesRepository.applyCategoryToExistingUsers(
                    updated.uuid,
                    {
                        isAutoAssignEnabled: updated.isAutoAssignEnabled,
                        defaultTrafficLimitBytes: updated.defaultTrafficLimitBytes,
                        defaultTrafficLimitStrategy: updated.defaultTrafficLimitStrategy,
                        tagRules: updated.tagRules,
                    },
                );

                const [profileUuidsResult, affectedLimitedUserIds] = await Promise.all([
                    this.queryBus.execute(
                        new GetProfileUuidsByTrafficLimitCategoryQuery(updated.uuid),
                    ),
                    this.trafficLimitCategoriesRepository.getAffectedLimitedUserIdsByCategoryUuid(
                        updated.uuid,
                    ),
                ]);

                if (!profileUuidsResult.isOk) {
                    this.logger.error(
                        `Failed to fetch profile UUIDs for traffic limit category ${updated.uuid} during applyToExistingUsers`,
                    );
                }

                let reactivatedUserIds: bigint[] = [];

                if (affectedLimitedUserIds.length > 0) {
                    const reconcileResult = await this.commandBus.execute(
                        new ReconcileLimitedUsersCommand(affectedLimitedUserIds),
                    );

                    if (!reconcileResult.isOk) {
                        throw new Error(
                            `Failed to reconcile limited users for category ${updated.uuid}`,
                        );
                    }

                    reactivatedUserIds = reconcileResult.response;
                }

                const refreshed =
                    (await this.trafficLimitCategoriesRepository.findByUUID(updated.uuid)) ??
                    updated;

                return {
                    notFound: false as const,
                    category: refreshed,
                    profileUuids: profileUuidsResult.isOk ? profileUuidsResult.response : [],
                    reactivatedUserIds,
                };
            });

            if (txResult.notFound) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NOT_FOUND);
            }

            let restartedAllNodes = false;

            if (txResult.reactivatedUserIds.length > 0) {
                if (txResult.reactivatedUserIds.length >= 10_000) {
                    await this.nodesQueuesService.startAllNodes({
                        emitter: 'updateTrafficLimitCategory',
                    });
                    restartedAllNodes = true;
                } else {
                    await this.usersQueuesService.fireUserEventBulk({
                        users: txResult.reactivatedUserIds.map((id: bigint) => ({ id })),
                        userEvent: EVENTS.USER.ENABLED,
                    });
                }
            }

            if (!restartedAllNodes) {
                for (const profileUuid of txResult.profileUuids) {
                    await this.nodesQueuesService.startAllNodesByProfile({
                        profileUuid,
                        emitter: 'updateTrafficLimitCategory',
                    });
                }
            }

            return ok(new TrafficLimitCategoryResponseModel(txResult.category));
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
            const txResult = await this.txHost.withTransaction(async () => {
                const category = await this.trafficLimitCategoriesRepository.findByUUID(uuid);

                if (!category) {
                    return {
                        notFound: true as const,
                    };
                }

                const profileUuidsResult = await this.queryBus.execute(
                    new GetProfileUuidsByTrafficLimitCategoryQuery(category.uuid),
                );

                if (!profileUuidsResult.isOk) {
                    this.logger.error(
                        `Failed to get profile UUIDs for traffic limit category ${category.uuid}: ${profileUuidsResult.message}`,
                    );
                }

                const affectedLimitedUserIds =
                    await this.trafficLimitCategoriesRepository.getAffectedLimitedUserIdsByCategoryUuid(
                        category.uuid,
                    );

                await this.trafficLimitCategoriesRepository.deleteByUUID(category.uuid);

                let reactivatedUserIds: bigint[] = [];

                if (affectedLimitedUserIds.length > 0) {
                    const reconcileResult = await this.commandBus.execute(
                        new ReconcileLimitedUsersCommand(affectedLimitedUserIds),
                    );

                    if (!reconcileResult.isOk) {
                        this.logger.error(
                            `Failed to reconcile limited users after deleting category ${category.uuid}: ${reconcileResult.message}`,
                        );
                        throw new Error(
                            `Failed to reconcile limited users after deleting category ${category.uuid}: ${reconcileResult.message}`,
                        );
                    }

                    reactivatedUserIds = reconcileResult.response;
                }

                return {
                    notFound: false as const,
                    categoryUuid: category.uuid,
                    profileUuids: profileUuidsResult.isOk ? profileUuidsResult.response : [],
                    reactivatedUserIds,
                };
            });

            if (txResult.notFound) {
                return fail(ERRORS.TRAFFIC_LIMIT_CATEGORY_NOT_FOUND);
            }

            let restartedAllNodes = false;

            if (txResult.reactivatedUserIds.length > 0) {
                if (txResult.reactivatedUserIds.length >= 10_000) {
                    this.logger.log(
                        `Deleting category ${txResult.categoryUuid} reactivated ${txResult.reactivatedUserIds.length} users (>= 10,000), restarting all nodes.`,
                    );

                    await this.nodesQueuesService.startAllNodes({
                        emitter: 'deleteTrafficLimitCategory',
                    });
                    restartedAllNodes = true;
                } else {
                    await this.usersQueuesService.fireUserEventBulk({
                        users: txResult.reactivatedUserIds.map((id: bigint) => ({ id })),
                        userEvent: EVENTS.USER.ENABLED,
                    });
                }
            }

            if (!restartedAllNodes) {
                for (const profileUuid of txResult.profileUuids) {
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
