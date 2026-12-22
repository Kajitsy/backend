import { z } from 'zod';

import { RESET_PERIODS } from '../constants';

export const BaseTrafficLimitCategorySchema = z.object({
    uuid: z.uuid(),
    name: z.string(),
    description: z.nullable(z.string()),
});

export const TrafficLimitCategorySchema = BaseTrafficLimitCategorySchema.extend({
    isAutoAssignEnabled: z.boolean(),
    defaultTrafficLimitBytes: z.number(),
    defaultTrafficLimitStrategy: z.enum(RESET_PERIODS),
    nodesCount: z.number(),
    usersCount: z.number(),
    createdAt: z.iso.datetime().transform((str) => new Date(str)),
    updatedAt: z.iso.datetime().transform((str) => new Date(str)),
});
