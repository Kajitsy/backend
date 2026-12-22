import { z } from 'zod';

import { REST_API, TRAFFIC_LIMIT_CATEGORIES_ROUTES } from '../../api';
import { getEndpointDetails, RESET_PERIODS } from '../../constants';
import {
    TrafficLimitCategorySchema,
    TrafficLimitCategoryTagRulesInputArraySchema,
} from '../../models';

export namespace CreateTrafficLimitCategoryCommand {
    export const url = REST_API.TRAFFIC_LIMIT_CATEGORIES.CREATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRAFFIC_LIMIT_CATEGORIES_ROUTES.CREATE,
        'post',
        'Create Traffic Limit Category',
        { scope: 'create', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        name: z
            .string()
            .trim()
            .min(2, 'Name must be at least 2 characters')
            .max(50, 'Name must be less than 50 characters'),
        description: z.nullish(
            z.string().trim().max(255, 'Description must be less than 255 characters'),
        ),
        isAutoAssignEnabled: z.boolean().optional().default(false),
        defaultTrafficLimitBytes: z.int().min(0).optional().default(0),
        defaultTrafficLimitStrategy: z
            .enum(RESET_PERIODS)
            .optional()
            .default(RESET_PERIODS.NO_RESET),
        applyToExistingUsers: z.boolean().optional().default(false),
        tagRules: TrafficLimitCategoryTagRulesInputArraySchema.optional().default([]),
    });

    export const ResponseSchema = z.object({
        response: TrafficLimitCategorySchema,
    });

    export type RequestBody = z.infer<typeof RequestBodySchema>;
    export type Response = z.infer<typeof ResponseSchema>;
}
