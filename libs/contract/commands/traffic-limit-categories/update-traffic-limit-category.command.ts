import { z } from 'zod';

import { REST_API, TRAFFIC_LIMIT_CATEGORIES_ROUTES } from '../../api';
import { getEndpointDetails, RESET_PERIODS } from '../../constants';
import {
    TrafficLimitCategorySchema,
    TrafficLimitCategoryTagRulesInputArraySchema,
} from '../../models';

export namespace UpdateTrafficLimitCategoryCommand {
    export const url = REST_API.TRAFFIC_LIMIT_CATEGORIES.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRAFFIC_LIMIT_CATEGORIES_ROUTES.UPDATE,
        'patch',
        'Update Traffic Limit Category',
        { scope: 'update', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        uuid: z.uuid(),
        name: z
            .string()
            .trim()
            .min(2, 'Name must be at least 2 characters')
            .max(50, 'Name must be less than 50 characters')
            .optional(),
        description: z.nullish(
            z.string().trim().max(255, 'Description must be less than 255 characters'),
        ),
        isAutoAssignEnabled: z.boolean().optional(),
        defaultTrafficLimitBytes: z.int().min(0).optional(),
        defaultTrafficLimitStrategy: z.enum(RESET_PERIODS).optional(),
        applyToExistingUsers: z.boolean().optional(),
        tagRules: TrafficLimitCategoryTagRulesInputArraySchema.optional(),
    });

    export const ResponseSchema = z.object({
        response: TrafficLimitCategorySchema,
    });

    export type RequestBody = z.infer<typeof RequestBodySchema>;
    export type Response = z.infer<typeof ResponseSchema>;
}
