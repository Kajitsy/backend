import { CONTROLLERS_INFO, TRAFFIC_LIMIT_CATEGORIES_CONTROLLER } from '@contract/api';
import { ROLE } from '@contract/constants';

import { Body, Controller, HttpStatus, Param, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Endpoint } from '@common/decorators/base-endpoint';
import { Roles } from '@common/decorators/roles/roles';
import { ApiScopeResource } from '@common/decorators/scopes';
import { HttpExceptionFilter } from '@common/exception/http-exception.filter';
import { JwtDefaultGuard } from '@common/guards/jwt-guards/def-jwt-guard';
import { RolesGuard } from '@common/guards/roles';
import { ScopesGuard } from '@common/guards/scopes';
import { errorHandler } from '@common/helpers/error-handler.helper';
import {
    CreateTrafficLimitCategoryCommand,
    DeleteTrafficLimitCategoryCommand,
    GetTrafficLimitCategoriesCommand,
    GetTrafficLimitCategoryCommand,
    UpdateTrafficLimitCategoryCommand,
} from '@libs/contracts/commands';

import {
    CreateTrafficLimitCategoryBodyDto,
    CreateTrafficLimitCategoryResponseDto,
    DeleteTrafficLimitCategoryParamDto,
    GetTrafficLimitCategoriesResponseDto,
    GetTrafficLimitCategoryParamDto,
    GetTrafficLimitCategoryResponseDto,
    UpdateTrafficLimitCategoryBodyDto,
    UpdateTrafficLimitCategoryResponseDto,
} from './dtos/traffic-limit-categories.dtos';
import { TrafficLimitCategoriesService } from './traffic-limit-categories.service';

@ApiBearerAuth('Authorization')
@ApiScopeResource(CONTROLLERS_INFO.TRAFFIC_LIMIT_CATEGORIES.resource)
@ApiTags(CONTROLLERS_INFO.TRAFFIC_LIMIT_CATEGORIES.tag)
@Roles(ROLE.ADMIN, ROLE.API)
@UseGuards(JwtDefaultGuard, RolesGuard, ScopesGuard)
@UseFilters(HttpExceptionFilter)
@Controller(TRAFFIC_LIMIT_CATEGORIES_CONTROLLER)
export class TrafficLimitCategoriesController {
    constructor(private readonly trafficLimitCategoriesService: TrafficLimitCategoriesService) {}

    @Endpoint({
        type: GetTrafficLimitCategoriesResponseDto,
        command: GetTrafficLimitCategoriesCommand,
        httpCode: HttpStatus.OK,
    })
    async getAllCategories(): Promise<GetTrafficLimitCategoriesResponseDto> {
        const result = await this.trafficLimitCategoriesService.getAllCategories();

        const data = errorHandler(result);
        return {
            response: data,
        };
    }

    @Endpoint({
        type: GetTrafficLimitCategoryResponseDto,
        command: GetTrafficLimitCategoryCommand,
        httpCode: HttpStatus.OK,
    })
    async getCategoryByUuid(
        @Param() param: GetTrafficLimitCategoryParamDto,
    ): Promise<GetTrafficLimitCategoryResponseDto> {
        const result = await this.trafficLimitCategoriesService.getCategoryByUuid(param.uuid);

        const data = errorHandler(result);
        return {
            response: data,
        };
    }

    @Endpoint({
        type: CreateTrafficLimitCategoryResponseDto,
        command: CreateTrafficLimitCategoryCommand,
        httpCode: HttpStatus.CREATED,
    })
    async createCategory(
        @Body() body: CreateTrafficLimitCategoryBodyDto,
    ): Promise<CreateTrafficLimitCategoryResponseDto> {
        const result = await this.trafficLimitCategoriesService.createCategory(body);

        const data = errorHandler(result);
        return {
            response: data,
        };
    }

    @Endpoint({
        type: UpdateTrafficLimitCategoryResponseDto,
        command: UpdateTrafficLimitCategoryCommand,
        httpCode: HttpStatus.OK,
    })
    async updateCategory(
        @Body() body: UpdateTrafficLimitCategoryBodyDto,
    ): Promise<UpdateTrafficLimitCategoryResponseDto> {
        const result = await this.trafficLimitCategoriesService.updateCategory(body);

        const data = errorHandler(result);
        return {
            response: data,
        };
    }

    @Endpoint({
        command: DeleteTrafficLimitCategoryCommand,
        httpCode: HttpStatus.NO_CONTENT,
    })
    async deleteCategory(@Param() param: DeleteTrafficLimitCategoryParamDto) {
        const result = await this.trafficLimitCategoriesService.deleteCategory(param.uuid);

        errorHandler(result);
        return;
    }
}
