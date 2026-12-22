import { z } from 'zod';

import { REST_API, TRAFFIC_LIMIT_CATEGORIES_ROUTES } from '../../api';
import { getEndpointDetails } from '../../constants';

export namespace DeleteTrafficLimitCategoryCommand {
    export const url = REST_API.TRAFFIC_LIMIT_CATEGORIES.DELETE;
    export const TSQ_url = url(':uuid');

    export const endpointDetails = getEndpointDetails(
        TRAFFIC_LIMIT_CATEGORIES_ROUTES.DELETE(':uuid'),
        'delete',
        'Delete Traffic Limit Category',
        { scope: 'delete', kind: 'write' },
    );

    export const RequestParamSchema = z.object({
        uuid: z.uuid(),
    });

    export type RequestParam = z.infer<typeof RequestParamSchema>;
}
