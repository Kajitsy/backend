import { z } from 'zod';

import { RESET_PERIODS } from '../constants';

export const UserTrafficLimitSchema = z.object({
    uuid: z.uuid(),
    categoryUuid: z.uuid(),
    categoryName: z.string(),
    trafficLimitBytes: z.number(),
    usedTrafficBytes: z.number(),
    lifetimeUsedTrafficBytes: z.number(),
    trafficLimitStrategy: z.enum(RESET_PERIODS),
    lastTrafficResetAt: z.nullable(z.iso.datetime().transform((str) => new Date(str))),
    lastTriggeredThreshold: z.int(),
    isLimited: z.boolean(),
    createdAt: z.iso.datetime().transform((str) => new Date(str)),
    updatedAt: z.iso.datetime().transform((str) => new Date(str)),
});

export const UserTrafficLimitInputSchema = z.object({
    categoryUuid: z.uuid(),
    trafficLimitBytes: z.number().min(0),
    trafficLimitStrategy: z.enum(RESET_PERIODS).default(RESET_PERIODS.NO_RESET),
});

export const UserTrafficLimitsInputArraySchema = z
    .array(UserTrafficLimitInputSchema)
    .refine((items) => new Set(items.map((item) => item.categoryUuid)).size === items.length, {
        error: 'Duplicate categoryUuid values are not allowed in trafficLimits',
    });
