import { z } from 'zod';

import { RESET_PERIODS, USERS_STATUS } from '../constants';

export const SubscriptionInfoSchema = z.object({
    isFound: z.boolean(),
    user: z.object({
        shortUuid: z.string(),
        daysLeft: z.number(),
        trafficUsed: z.string(),
        trafficLimit: z.string(),
        lifetimeTrafficUsed: z.string(),
        trafficUsedBytes: z.string(),
        trafficLimitBytes: z.string(),
        lifetimeTrafficUsedBytes: z.string(),
        username: z.string(),
        expiresAt: z.iso.datetime().transform((str) => new Date(str)),
        isActive: z.boolean(),
        userStatus: z.enum(USERS_STATUS),
        trafficLimitStrategy: z.enum(RESET_PERIODS),
        trafficLimits: z
            .array(
                z.object({
                    categoryName: z.string(),
                    trafficLimit: z.string(),
                    trafficUsed: z.string(),
                    trafficLimitBytes: z.string(),
                    trafficUsedBytes: z.string(),
                    trafficLimitStrategy: z.enum(RESET_PERIODS),
                    isLimited: z.boolean(),
                }),
            )
            .optional(),
    }),
    links: z.array(z.string()),
    ssConfLinks: z.record(z.string(), z.string()),
    subscriptionUrl: z.string(),
});
