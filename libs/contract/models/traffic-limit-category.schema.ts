import { z } from 'zod';

export const BaseTrafficLimitCategorySchema = z.object({
    uuid: z.uuid(),
    name: z.string(),
    description: z.nullable(z.string()),
});

export const TrafficLimitCategorySchema = BaseTrafficLimitCategorySchema.extend({
    nodesCount: z.number(),
    usersCount: z.number(),
    createdAt: z.iso.datetime().transform((str) => new Date(str)),
    updatedAt: z.iso.datetime().transform((str) => new Date(str)),
});
