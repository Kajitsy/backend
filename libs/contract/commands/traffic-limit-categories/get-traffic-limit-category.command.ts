import { z } from 'zod';

import { REST_API, TRAFFIC_LIMIT_CATEGORIES_ROUTES } from '../../api';
import { getEndpointDetails } from '../../constants';
import { TrafficLimitCategorySchema } from '../../models';

export namespace GetTrafficLimitCategoryCommand {
    export const url = REST_API.TRAFFIC_LIMIT_CATEGORIES.GET;
    export const TSQ_url = url(':uuid');

    export const endpointDetails = getEndpointDetails(
        TRAFFIC_LIMIT_CATEGORIES_ROUTES.GET(':uuid'),
        'get',
        'Get Traffic Limit Category by uuid',
        { scope: 'get', kind: 'read' },
    );

    export const RequestParamSchema = z.object({
        uuid: z.uuid(),
    });

    export const ResponseSchema = z.object({
        response: TrafficLimitCategorySchema,
    });

    export type RequestParam = z.infer<typeof RequestParamSchema>;
    export type Response = z.infer<typeof ResponseSchema>;
}
