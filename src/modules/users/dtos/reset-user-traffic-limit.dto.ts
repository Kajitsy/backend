import { createZodDto } from 'nestjs-zod';

import { ResetUserTrafficLimitCommand } from '@libs/contracts/commands';

export class ResetUserTrafficLimitParamDto extends createZodDto(
    ResetUserTrafficLimitCommand.RequestParamSchema,
) {}

export class ResetUserTrafficLimitBodyDto extends createZodDto(
    ResetUserTrafficLimitCommand.RequestBodySchema,
) {}
