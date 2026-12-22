import { getNextTrafficResetAt } from '@common/utils/get-next-traffic-reset-at.util';
import type { TResetPeriods } from '@libs/contracts/constants';

export interface IEffectiveUserTraffic {
    trafficLimitBytes: bigint;
    usedTrafficBytes: bigint;
    remainingTrafficBytes: bigint;
    hasCustomLimits: boolean;
}

export function getEffectiveUserTraffic(user: {
    trafficLimitBytes: bigint;
    userTraffic: { usedTrafficBytes: bigint };
    trafficLimits: { trafficLimitBytes: bigint; usedTrafficBytes: bigint }[];
}): IEffectiveUserTraffic {
    if (user.trafficLimits.length === 0) {
        const trafficLimitBytes = user.trafficLimitBytes;
        const usedTrafficBytes = user.userTraffic.usedTrafficBytes;
        const remainingTrafficBytes =
            trafficLimitBytes === 0n
                ? 0n
                : trafficLimitBytes > usedTrafficBytes
                  ? trafficLimitBytes - usedTrafficBytes
                  : 0n;

        return {
            trafficLimitBytes,
            usedTrafficBytes,
            remainingTrafficBytes,
            hasCustomLimits: false,
        };
    }

    let total = user.trafficLimitBytes > 0n ? user.trafficLimitBytes : 0n;
    for (const limit of user.trafficLimits) {
        if (limit.trafficLimitBytes > 0n) {
            total += limit.trafficLimitBytes;
        }
    }

    // When total > 0 (there are finite limits), sum usedTrafficBytes ONLY across buckets with limit > 0
    // so traffic from unlimited (= 0) buckets never overflows the finite progress bar.
    // When total === 0 (all limits are unlimited), sum all usedTrafficBytes across all buckets.
    let used = 0n;
    if (total > 0n) {
        if (user.trafficLimitBytes > 0n) {
            used += user.userTraffic.usedTrafficBytes;
        }
        for (const limit of user.trafficLimits) {
            if (limit.trafficLimitBytes > 0n) {
                used += limit.usedTrafficBytes;
            }
        }
    } else {
        used = user.userTraffic.usedTrafficBytes;
        for (const limit of user.trafficLimits) {
            used += limit.usedTrafficBytes;
        }
    }

    const remainingTrafficBytes = total === 0n ? 0n : total > used ? total - used : 0n;

    return {
        trafficLimitBytes: total,
        usedTrafficBytes: used,
        remainingTrafficBytes,
        hasCustomLimits: true,
    };
}

export function getEffectiveNextTrafficResetAt(user: {
    trafficLimitBytes: bigint;
    trafficLimitStrategy: TResetPeriods;
    createdAt: Date;
    trafficLimits: {
        trafficLimitBytes: bigint;
        trafficLimitStrategy: TResetPeriods;
        createdAt: Date;
    }[];
}): Date | null {
    if (user.trafficLimits.length === 0) {
        return getNextTrafficResetAt(user.trafficLimitStrategy, user.createdAt);
    }

    const dates: Date[] = [];

    if (user.trafficLimitBytes > 0n) {
        const baseNext = getNextTrafficResetAt(user.trafficLimitStrategy, user.createdAt);
        if (baseNext !== null) {
            dates.push(baseNext);
        }
    }

    for (const limit of user.trafficLimits) {
        if (limit.trafficLimitBytes === 0n) {
            continue;
        }
        const limitNext = getNextTrafficResetAt(limit.trafficLimitStrategy, limit.createdAt);
        if (limitNext !== null) {
            dates.push(limitNext);
        }
    }

    if (dates.length === 0) {
        return getNextTrafficResetAt(user.trafficLimitStrategy, user.createdAt);
    }

    let earliest = dates[0];
    for (let i = 1; i < dates.length; i++) {
        if (dates[i].getTime() < earliest.getTime()) {
            earliest = dates[i];
        }
    }

    return earliest;
}

export function getEffectiveLastTrafficResetAt(user: {
    lastTrafficResetAt: Date | null;
    trafficLimits: { lastTrafficResetAt: Date | null }[];
}): Date | null {
    let latest: Date | null = user.lastTrafficResetAt;

    for (const limit of user.trafficLimits) {
        if (
            limit.lastTrafficResetAt !== null &&
            (latest === null || limit.lastTrafficResetAt.getTime() > latest.getTime())
        ) {
            latest = limit.lastTrafficResetAt;
        }
    }

    return latest;
}

export function isUserEligibleForNode(
    user: {
        isBaseTrafficLimited: boolean;
        trafficLimitStatuses: { categoryUuid: string; isLimited: boolean }[];
    },
    nodeTrafficLimitCategoryUuid: string | null,
): boolean {
    if (nodeTrafficLimitCategoryUuid !== null) {
        const entry = user.trafficLimitStatuses.find(
            (status) => status.categoryUuid === nodeTrafficLimitCategoryUuid,
        );
        if (entry) {
            return !entry.isLimited;
        }
    }

    return !user.isBaseTrafficLimited;
}

export function areAllUserLimitsExhausted(
    user: {
        trafficLimitBytes: bigint;
        userTraffic: { usedTrafficBytes: bigint; isBaseTrafficLimited?: boolean };
        trafficLimits: {
            trafficLimitBytes: bigint;
            usedTrafficBytes: bigint;
            isLimited?: boolean;
        }[];
    },
    hasUncoveredBaseNode = false,
): boolean {
    const baseExhausted =
        user.trafficLimitBytes > 0n && user.userTraffic.usedTrafficBytes >= user.trafficLimitBytes;

    if (user.trafficLimits.length === 0) {
        return baseExhausted;
    }

    const allCategoriesExhausted = user.trafficLimits.every(
        (limit) =>
            limit.trafficLimitBytes > 0n && limit.usedTrafficBytes >= limit.trafficLimitBytes,
    );

    const baseAllowsTraffic = user.trafficLimitBytes > 0n ? !baseExhausted : hasUncoveredBaseNode;

    return allCategoriesExhausted && !baseAllowsTraffic;
}
