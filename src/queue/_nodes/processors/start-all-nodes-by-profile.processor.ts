import { Job } from 'bullmq';
import pMap from 'p-map';
import semver from 'semver';

import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Scope } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';

import { AxiosService } from '@common/axios/axios.service';
import { RawCacheService } from '@common/raw-cache';
import { CACHE_KEYS, CACHE_KEYS_TTL } from '@libs/contracts/constants';

import { ConfigProfileInboundEntity } from '@modules/config-profiles/entities';
import { GetResolvedIntegrationsQuery } from '@modules/node-integrations/queries/get-resolved-integrations';
import { mergeNodeIntegrations } from '@modules/node-integrations/utils';
import { NodePluginEntity } from '@modules/node-plugins/entities';
import { GetAllPluginsQuery } from '@modules/node-plugins/queries/get-all-plugins';
import { NodesEntity } from '@modules/nodes';
import { UpdateNodeCommand } from '@modules/nodes/commands/update-node';
import { FindNodesByCriteriaQuery } from '@modules/nodes/queries/find-nodes-by-criteria';
import {
    GetPreparedConfigWithUsersQuery,
    IGetPreparedConfigWithUsersResponse,
} from '@modules/users/queries/get-prepared-config-with-users/get-prepared-config-with-users.query';

import { NodesQueuesService } from '@queue/_nodes';

import { QUEUES_NAMES } from '../../queue.enum';
import { NODES_JOB_NAMES } from '../constants';

@Processor(
    {
        name: QUEUES_NAMES.NODES.START_ALL_BY_PROFILE,
        scope: Scope.REQUEST,
    },
    {
        concurrency: 5,
    },
)
export class StartAllNodesByProfileQueueProcessor extends WorkerHost {
    private readonly logger = new Logger(StartAllNodesByProfileQueueProcessor.name);
    private readonly CONCURRENCY: number;

    constructor(
        private readonly axios: AxiosService,
        private readonly nodesQueuesService: NodesQueuesService,
        private readonly queryBus: QueryBus,
        private readonly commandBus: CommandBus,
        private readonly rawCacheService: RawCacheService,
    ) {
        super();
        this.CONCURRENCY = 20;
    }

    async process(job: Job) {
        switch (job.name) {
            case NODES_JOB_NAMES.START_ALL_BY_PROFILE:
                return await this.handleStartAllNodesByProfile(job.data);
            default:
                this.logger.warn(`Job "${job.name}" is not handled.`);
                break;
        }
    }

    private async handleStartAllNodesByProfile(payload: {
        profileUuid: string;
        emitter: string;
        force?: boolean;
    }) {
        await this.nodesQueuesService.queues.startNode.pause();
        await this.nodesQueuesService.queues.startAllNodes.pause();

        const connectingNodeUuids = new Set<string>();

        try {
            const findNodesByCriteriaResult = await this.queryBus.execute(
                new FindNodesByCriteriaQuery({
                    isDisabled: false,
                    activeConfigProfileUuid: payload.profileUuid,
                }),
            );

            if (!findNodesByCriteriaResult.isOk) {
                return;
            }

            const { response: nodes } = findNodesByCriteriaResult;

            const BASE_CATEGORY_KEY = '__BASE__';
            const inboundsByCategoryKey = new Map<
                string,
                {
                    categoryUuid: string | null;
                    inbounds: Map<string, ConfigProfileInboundEntity>;
                }
            >();
            const activeNodeTags = new Map<string, string[]>();
            const nodesToStart: NodesEntity[] = [];

            for (const node of nodes) {
                await this.rawCacheService.delMany([
                    CACHE_KEYS.NODE_SYSTEM_STATS(node.uuid),
                    CACHE_KEYS.NODE_USERS_ONLINE(node.uuid),
                    CACHE_KEYS.NODE_XRAY_UPTIME(node.uuid),
                ]);

                if (node.activeInbounds.length === 0) {
                    this.logger.warn(
                        `No active inbounds found for node ${node.uuid} with profile ${payload.profileUuid}, disabling and clearing profile from node...`,
                    );

                    await this.commandBus.execute(
                        new UpdateNodeCommand({
                            uuid: node.uuid,
                            isDisabled: true,
                            activeConfigProfileUuid: null,
                            isConnecting: false,
                            isConnected: false,
                            lastStatusMessage: null,
                            lastStatusChange: new Date(),
                        }),
                    );

                    await this.nodesQueuesService.stopNode({
                        nodeUuid: node.uuid,
                        isNeedToBeDeleted: false,
                    });

                    continue;
                }

                this.logger.log(
                    `Node ${node.uuid} has ${node.activeInbounds.length} active inbounds.`,
                );

                const categoryKey = node.trafficLimitCategoryUuid ?? BASE_CATEGORY_KEY;
                let group = inboundsByCategoryKey.get(categoryKey);
                if (!group) {
                    group = {
                        categoryUuid: node.trafficLimitCategoryUuid,
                        inbounds: new Map<string, ConfigProfileInboundEntity>(),
                    };
                    inboundsByCategoryKey.set(categoryKey, group);
                }

                for (const inbound of node.activeInbounds) {
                    if (!group.inbounds.has(inbound.tag)) {
                        group.inbounds.set(inbound.tag, inbound);
                    }
                }

                activeNodeTags.set(
                    node.uuid,
                    node.activeInbounds.map((inbound) => inbound.tag),
                );
                nodesToStart.push(node);
            }

            if (nodesToStart.length === 0 || inboundsByCategoryKey.size === 0) {
                return;
            }

            const pluginsResult = await this.queryBus.execute(new GetAllPluginsQuery(true));

            if (!pluginsResult.isOk) {
                this.logger.error(`Failed to get all plugins: ${pluginsResult.message}`);
                return;
            }

            const pluginsMap = new Map<string, NodePluginEntity>(
                pluginsResult.response.map((plugin) => [plugin.uuid, plugin]),
            );

            const integrationsResult = await this.queryBus.execute(
                new GetResolvedIntegrationsQuery([
                    ...new Set(nodesToStart.flatMap((node) => node.integrationUuids)),
                ]),
            );

            if (!integrationsResult.isOk) {
                this.logger.error(`Failed to resolve integrations: ${integrationsResult.message}`);
                return;
            }

            const startTime = Date.now();

            const configsByCategoryKey = new Map<
                string,
                {
                    xrayConfig: IGetPreparedConfigWithUsersResponse['config'];
                    hashesPayload: IGetPreparedConfigWithUsersResponse['hashesPayload'];
                }
            >();

            for (const [categoryKey, group] of inboundsByCategoryKey.entries()) {
                const configResult = await this.queryBus.execute(
                    new GetPreparedConfigWithUsersQuery(
                        payload.profileUuid,
                        Array.from(group.inbounds.values()),
                        group.categoryUuid,
                    ),
                );

                if (!configResult.isOk) {
                    throw new Error(
                        `Failed to get config for profile ${payload.profileUuid} and category ${categoryKey}`,
                    );
                }

                configsByCategoryKey.set(categoryKey, {
                    xrayConfig: configResult.response.config,
                    hashesPayload: configResult.response.hashesPayload,
                });
            }

            this.logger.log(
                `Generated ${configsByCategoryKey.size} config(s) for nodes by Profile in ${Date.now() - startTime}ms`,
            );

            for (const node of nodesToStart) {
                await this.commandBus.execute(
                    new UpdateNodeCommand({
                        uuid: node.uuid,
                        isConnecting: true,
                    }),
                );
                connectingNodeUuids.add(node.uuid);
            }

            const mapper = async (node: NodesEntity) => {
                const categoryKey = node.trafficLimitCategoryUuid ?? BASE_CATEGORY_KEY;
                const preparedConfig = configsByCategoryKey.get(categoryKey);

                if (!preparedConfig) {
                    throw new Error(`Failed to get config for category ${categoryKey}`);
                }

                const nodeTags = activeNodeTags.get(node.uuid);

                if (!nodeTags) {
                    throw new Error('Failed to get active node inbounds tags');
                }

                const activeNodeInboundsTags = new Set(nodeTags);

                const nodeIntegrations = mergeNodeIntegrations(
                    node.integrationUuids
                        .map((uuid) => integrationsResult.response.get(uuid))
                        .filter((integration) => integration !== undefined),
                );

                let pluginsSupported = true;
                const xrayStatusResponse = await this.axios.getNodeHealth({
                    address: node.address,
                    port: node.port,
                    proxyUrl: node.proxyUrl,
                });

                if (!xrayStatusResponse.isOk) {
                    await this.commandBus.execute(
                        new UpdateNodeCommand({
                            uuid: node.uuid,
                            lastStatusMessage: xrayStatusResponse.message ?? null,
                            lastStatusChange: new Date(),
                            isConnected: false,
                            isConnecting: false,
                        }),
                    );
                    connectingNodeUuids.delete(node.uuid);

                    this.logger.error(
                        `Pre-check failed. Node: ${node.uuid} – ${node.address}:${node.port}, error: ${xrayStatusResponse.message}`,
                    );

                    return;
                }

                if (
                    xrayStatusResponse.response.nodeVersion === null ||
                    xrayStatusResponse.response.nodeVersion === undefined
                ) {
                    await this.commandBus.execute(
                        new UpdateNodeCommand({
                            uuid: node.uuid,
                            lastStatusMessage:
                                'Unknown node version. Please upgrade Remnawave Node to the latest version.',
                            lastStatusChange: new Date(),
                            isConnected: false,
                            isConnecting: false,
                        }),
                    );
                    connectingNodeUuids.delete(node.uuid);

                    this.logger.error(
                        `Node ${node.uuid} – unknown node version. Please upgrade Remnawave Node to the latest version.`,
                    );
                    return;
                } else if (semver.lt(xrayStatusResponse.response.nodeVersion, '2.7.0')) {
                    pluginsSupported = false;

                    this.logger.warn(
                        `Node ${node.uuid} running on outdated version of Remnawave Node. Please upgrade to the latest version. Some features may not work properly.`,
                    );
                }

                if (pluginsSupported) {
                    let plugin: {
                        uuid: string;
                        config: Record<string, unknown>;
                        name: string;
                    } | null = null;

                    if (node.activePluginUuid) {
                        const nodePlugin = pluginsMap.get(node.activePluginUuid);

                        if (!nodePlugin) {
                            await this.commandBus.execute(
                                new UpdateNodeCommand({
                                    uuid: node.uuid,
                                    isConnecting: false,
                                    isConnected: false,
                                    lastStatusMessage: `Node plugin not found: ${node.activePluginUuid}`,
                                    lastStatusChange: new Date(),
                                }),
                            );
                            connectingNodeUuids.delete(node.uuid);
                            this.logger.error(`Node plugin not found: ${node.activePluginUuid}`);
                            return;
                        }

                        plugin = {
                            uuid: nodePlugin.uuid,
                            config: nodePlugin.pluginConfig as Record<string, unknown>,
                            name: nodePlugin.name,
                        };
                    }

                    const syncNodePluginsResponse = await this.axios.syncNodePlugins(
                        {
                            plugin,
                        },
                        {
                            address: node.address,
                            port: node.port,
                            proxyUrl: node.proxyUrl,
                        },
                    );

                    if (!syncNodePluginsResponse.isOk) {
                        await this.commandBus.execute(
                            new UpdateNodeCommand({
                                uuid: node.uuid,
                                isConnecting: false,
                                isConnected: false,
                                lastStatusMessage: `Failed to sync node plugins: ${syncNodePluginsResponse.message}`,
                                lastStatusChange: new Date(),
                            }),
                        );
                        connectingNodeUuids.delete(node.uuid);

                        this.logger.error(
                            `Failed to sync node plugins: ${syncNodePluginsResponse.message}`,
                        );
                        return;
                    }
                }

                const filteredInboundsHashes = preparedConfig.hashesPayload.inbounds.filter(
                    (inbound) => activeNodeInboundsTags.has(inbound.tag),
                );

                const startXrayResponse = await this.axios.startXray(
                    {
                        xrayConfig: {
                            ...preparedConfig.xrayConfig,
                            inbounds: preparedConfig.xrayConfig.inbounds!.filter(
                                (inbound) =>
                                    activeNodeInboundsTags.has(inbound.tag!) ||
                                    this.isUnsecureInbound(inbound.protocol),
                            ),
                        } as unknown as Record<string, unknown>,
                        internals: {
                            hashes: {
                                emptyConfig: preparedConfig.hashesPayload.emptyConfig,
                                inbounds: filteredInboundsHashes,
                            },
                            forceRestart: payload.force ?? false,
                            metadata: {
                                uuid: node.uuid,
                                name: node.name,
                                countryCode: node.countryCode,
                                id: Number(node.id),
                                tags: node.tags,
                            },
                            integrations: nodeIntegrations,
                        },
                    },
                    {
                        address: node.address,
                        port: node.port,
                        proxyUrl: node.proxyUrl,
                    },
                );

                switch (startXrayResponse.isOk) {
                    case false:
                        await this.commandBus.execute(
                            new UpdateNodeCommand({
                                uuid: node.uuid,
                                lastStatusMessage: startXrayResponse.message ?? null,
                                lastStatusChange: new Date(),
                                isConnected: false,
                                isConnecting: false,
                            }),
                        );
                        connectingNodeUuids.delete(node.uuid);

                        return;
                    case true:
                        const nodeResponse = startXrayResponse.response;

                        await this.rawCacheService.setMany([
                            {
                                key: CACHE_KEYS.NODE_SYSTEM_STATS(node.uuid),
                                value: nodeResponse.system.stats,
                                ttlSeconds: CACHE_KEYS_TTL.NODE_SYSTEM_STATS,
                            },
                            {
                                key: CACHE_KEYS.NODE_SYSTEM_INFO(node.uuid),
                                value: nodeResponse.system.info,
                            },
                            {
                                key: CACHE_KEYS.NODE_VERSIONS(node.uuid),
                                value:
                                    nodeResponse.nodeInformation.version && nodeResponse.version
                                        ? {
                                              xray: nodeResponse.version,
                                              node: nodeResponse.nodeInformation.version,
                                          }
                                        : null,
                            },
                        ]);

                        await this.commandBus.execute(
                            new UpdateNodeCommand({
                                uuid: node.uuid,
                                isConnected: nodeResponse.isStarted,
                                lastStatusMessage: nodeResponse.error ?? null,
                                lastStatusChange: new Date(),
                                isConnecting: false,
                            }),
                        );
                        connectingNodeUuids.delete(node.uuid);

                        return;
                }
            };

            await pMap(nodesToStart, mapper, { concurrency: this.CONCURRENCY });

            this.logger.log(
                `Started all nodes with profile ${payload.profileUuid} in ${Date.now() - startTime}ms`,
            );
        } catch (error) {
            this.logger.error(
                `Error handling "${NODES_JOB_NAMES.START_ALL_BY_PROFILE}" job: ${error}`,
            );

            for (const nodeUuid of connectingNodeUuids) {
                try {
                    await this.commandBus.execute(
                        new UpdateNodeCommand({
                            uuid: nodeUuid,
                            isConnecting: false,
                        }),
                    );
                } catch (resetError) {
                    this.logger.error(
                        `Failed to reset isConnecting flag for node ${nodeUuid}: ${resetError}`,
                    );
                }
            }
        } finally {
            await this.nodesQueuesService.queues.startNode.resume();
            await this.nodesQueuesService.queues.startAllNodes.resume();
        }
    }

    private isUnsecureInbound(protocol: string): boolean {
        return ['dokodemo-door', 'http', 'mixed', 'tun', 'tunnel', 'wireguard'].includes(protocol);
    }
}
