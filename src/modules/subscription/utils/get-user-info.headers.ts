import dayjs from 'dayjs';

import { UserEntity } from '@modules/users/entities';
import {
    getEffectiveNextTrafficResetAt,
    getEffectiveUserTraffic,
} from '@modules/users/utils/effective-traffic-limit.util';

interface SubscriptionUserInfo {
    download: number;
    expire: number;
    total: number;
    upload: number;
}

export function getSubscriptionUserInfo(user: UserEntity): SubscriptionUserInfo {
    const effective = getEffectiveUserTraffic(user);

    return {
        upload: 0,
        download: Number(effective.usedTrafficBytes),
        total: Number(effective.trafficLimitBytes),
        // TODO: remove after XTLS Standards published
        expire: user.expireAt.getFullYear() !== 2099 ? dayjs(user.expireAt).unix() : 0,
    };
}

export function getSubscriptionRefillDate(user: UserEntity): string | undefined {
    const nextResetAt = getEffectiveNextTrafficResetAt(user);

    return nextResetAt ? dayjs(nextResetAt).unix().toString() : undefined;
}
