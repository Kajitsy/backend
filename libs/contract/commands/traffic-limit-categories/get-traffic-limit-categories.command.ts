import { z } from 'zod';

import { REST_API, TRAFFIC_LIMIT_CATEGORIES_ROUTES } from '../../api';
import { getEndpointDetails } from '../../constants';
import { TrafficLimitCategorySchema } from '../../models';

export namespace GetTrafficLimitCategoriesCommand {
    export const url = REST_API.TRAFFIC_LIMIT_CATEGORIES.GET_ALL;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRAFFIC_LIMIT_CATEGORIES_ROUTES.GET_ALL,
        'get',
        'Get all Traffic Limit Categories',
        { scope: 'list', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            total: z.number(),
            trafficLimitCategories: z.array(TrafficLimitCategorySchema),
        }),
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
