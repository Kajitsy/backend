import { createZodDto } from 'nestjs-zod';

import {
    CreateTrafficLimitCategoryCommand,
    DeleteTrafficLimitCategoryCommand,
    GetTrafficLimitCategoriesCommand,
    GetTrafficLimitCategoryCommand,
    UpdateTrafficLimitCategoryCommand,
} from '@libs/contracts/commands';

export class GetTrafficLimitCategoriesResponseDto extends createZodDto(
    GetTrafficLimitCategoriesCommand.ResponseSchema,
) {}

export class GetTrafficLimitCategoryParamDto extends createZodDto(
    GetTrafficLimitCategoryCommand.RequestParamSchema,
) {}

export class GetTrafficLimitCategoryResponseDto extends createZodDto(
    GetTrafficLimitCategoryCommand.ResponseSchema,
) {}

export class CreateTrafficLimitCategoryBodyDto extends createZodDto(
    CreateTrafficLimitCategoryCommand.RequestBodySchema,
) {}

export class CreateTrafficLimitCategoryResponseDto extends createZodDto(
    CreateTrafficLimitCategoryCommand.ResponseSchema,
) {}

export class UpdateTrafficLimitCategoryBodyDto extends createZodDto(
    UpdateTrafficLimitCategoryCommand.RequestBodySchema,
) {}

export class UpdateTrafficLimitCategoryResponseDto extends createZodDto(
    UpdateTrafficLimitCategoryCommand.ResponseSchema,
) {}

export class DeleteTrafficLimitCategoryParamDto extends createZodDto(
    DeleteTrafficLimitCategoryCommand.RequestParamSchema,
) {}
