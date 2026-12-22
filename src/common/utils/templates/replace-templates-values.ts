import dayjs from 'dayjs';

import { TUsersStatus, USERS_STATUS_VALUES } from '@libs/contracts/constants';

import { SubscriptionSettingsEntity } from '@modules/subscription-settings/entities';
import { UserEntity } from '@modules/users/entities';
import {
    getEffectiveLastTrafficResetAt,
    getEffectiveNextTrafficResetAt,
    getEffectiveUserTraffic,
} from '@modules/users/utils/effective-traffic-limit.util';

import { prettyBytesUtil } from '../bytes';
import { parseTemplate, renderTemplate } from './template-parser';
import { DEFAULT_DATE_FORMAT, TemplateResolvers } from './template-variables';

const USER_STATUS_LABELS = Object.fromEntries(
    USERS_STATUS_VALUES.map((status) => [status, status.charAt(0) + status.slice(1).toLowerCase()]),
) as Record<TUsersStatus, string>;

export class TemplateEngine {
    static replace(template: string, resolvers: TemplateResolvers): string {
        return renderTemplate(parseTemplate(template), resolvers);
    }

    static createUserValueMap(
        user: UserEntity,
        subscriptionSettings: SubscriptionSettingsEntity,
        subPublicDomain: string,
    ): TemplateResolvers {
        const effective = getEffectiveUserTraffic(user);
        const effectiveNextResetAt = getEffectiveNextTrafficResetAt(user);
        const effectiveLastResetAt = getEffectiveLastTrafficResetAt(user);

        const formatDate = (date: Date | null, args: { format?: string }): string =>
            date ? dayjs(date).format(args.format || DEFAULT_DATE_FORMAT) : '';

        return {
            DAYS_LEFT: () => Math.max(0, dayjs(user.expireAt).diff(dayjs(), 'day')),
            TRAFFIC_USED: () => prettyBytesUtil(effective.usedTrafficBytes, true, 3),
            TRAFFIC_LEFT: () => prettyBytesUtil(effective.remainingTrafficBytes, true, 3),
            TOTAL_TRAFFIC: () => prettyBytesUtil(effective.trafficLimitBytes, true, 3),
            STATUS: (args) => args[user.status] ?? USER_STATUS_LABELS[user.status],
            USERNAME: () => user.username,
            EMAIL: () => user.email || '',
            TELEGRAM_ID: () => user.telegramId?.toString() || '',
            SUBSCRIPTION_URL: () => `https://${subPublicDomain}/${user.shortUuid}`,
            TAG: () => user.tag || '',
            EXPIRE_UNIX: () => dayjs(user.expireAt).unix(),
            SHORT_UUID: () => user.shortUuid,
            ID: () => user.id.toString(),
            TRAFFIC_USED_BYTES: () => effective.usedTrafficBytes.toString(),
            TRAFFIC_LEFT_BYTES: () => effective.remainingTrafficBytes.toString(),
            TOTAL_TRAFFIC_BYTES: () => effective.trafficLimitBytes.toString(),
            RESET_STRATEGY: (args) => args[user.trafficLimitStrategy] ?? user.trafficLimitStrategy,
            LIFETIME_USED_BYTES: () => user.userTraffic.lifetimeUsedTrafficBytes.toString(),
            CREATED_AT_UNIX: () => dayjs(user.createdAt).unix(),
            LAST_TRAFFIC_RESET_AT_UNIX: () =>
                effectiveLastResetAt ? dayjs(effectiveLastResetAt).unix() : 0,
            LAST_TRAFFIC_RESET_AT: (args) => formatDate(effectiveLastResetAt, args),
            NEXT_TRAFFIC_RESET_AT_UNIX: () =>
                effectiveNextResetAt ? dayjs(effectiveNextResetAt).unix() : 0,
            NEXT_TRAFFIC_RESET_AT: (args) => formatDate(effectiveNextResetAt, args),
            SS_HWID_LIMIT: () =>
                (user.hwidDeviceLimit !== null
                    ? user.hwidDeviceLimit
                    : (subscriptionSettings.hwidSettings.fallbackDeviceLimit ?? 0)
                ).toString(),
            DESCRIPTION: () => user.description ?? '',
        };
    }

    static formatWithUser(
        template: string,
        user: UserEntity,
        subscriptionSettings: SubscriptionSettingsEntity,
        subPublicDomain: string,
    ): string {
        return this.replace(
            template,
            this.createUserValueMap(user, subscriptionSettings, subPublicDomain),
        );
    }
}
