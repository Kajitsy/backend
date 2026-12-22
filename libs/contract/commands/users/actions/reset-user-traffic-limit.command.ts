import { z } from 'zod';

import { REST_API, USERS_ROUTES } from '../../../api';
import { getEndpointDetails } from '../../../constants';
import { numberParamSchema } from '../../../models';
import { UserResponseSchema } from '../user.response';

export namespace ResetUserTrafficLimitCommand {
    export const url = REST_API.USERS.ACTIONS.RESET_TRAFFIC_LIMIT;
    export const TSQ_url = url(':userId');

    export const endpointDetails = getEndpointDetails(
        USERS_ROUTES.ACTIONS.RESET_TRAFFIC_LIMIT(':userId'),
        'post',
        'Reset user traffic limit',
        { scope: 'reset-traffic-limit', kind: 'write' },
    );

    export const RequestParamSchema = z.object({
        userId: numberParamSchema,
    });

    export const RequestBodySchema = z.object({
        categoryUuid: z
            .nullable(z.uuid())
            .describe('Category UUID to reset, or null to reset base traffic limit'),
    });

    export const ResponseSchema = UserResponseSchema;

    export type RequestParam = z.infer<typeof RequestParamSchema>;
    export type RequestBody = z.infer<typeof RequestBodySchema>;
    export type Response = z.infer<typeof ResponseSchema>;
}
