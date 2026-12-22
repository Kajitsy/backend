import { z } from 'zod';

import { RESET_PERIODS } from '../constants';

export const BaseTrafficLimitCategorySchema = z.object({
    uuid: z.uuid(),
    name: z.string(),
    description: z.nullable(z.string()),
});

export const TrafficLimitCategoryTagRuleSchema = z.object({
    uuid: z.uuid(),
    tag: z.string(),
    trafficLimitBytes: z.number(),
    trafficLimitStrategy: z.enum(RESET_PERIODS),
    createdAt: z.iso.datetime().transform((str) => new Date(str)),
    updatedAt: z.iso.datetime().transform((str) => new Date(str)),
});

export const TrafficLimitCategoryTagRuleInputSchema = z.object({
    tag: z
        .string()
        .trim()
        .toUpperCase()
        .min(1, 'Tag must be at least 1 character')
        .max(16, 'Tag must be at most 16 characters')
        .regex(/^[A-Z0-9_]+$/, 'Tag can only contain uppercase letters, numbers, and underscores'),
    trafficLimitBytes: z.int().min(0),
    trafficLimitStrategy: z.enum(RESET_PERIODS).default(RESET_PERIODS.NO_RESET),
});

export const TrafficLimitCategoryTagRulesInputArraySchema = z
    .array(TrafficLimitCategoryTagRuleInputSchema)
    .refine((items) => new Set(items.map((item) => item.tag)).size === items.length, {
        error: 'Duplicate tariff tags are not allowed',
    });

export const TrafficLimitCategorySchema = BaseTrafficLimitCategorySchema.extend({
    isAutoAssignEnabled: z.boolean(),
    defaultTrafficLimitBytes: z.number(),
    defaultTrafficLimitStrategy: z.enum(RESET_PERIODS),
    nodesCount: z.number(),
    usersCount: z.number(),
    tagRules: z.array(TrafficLimitCategoryTagRuleSchema),
    createdAt: z.iso.datetime().transform((str) => new Date(str)),
    updatedAt: z.iso.datetime().transform((str) => new Date(str)),
});
