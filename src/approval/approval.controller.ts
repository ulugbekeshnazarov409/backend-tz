import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentAuth } from '../auth/current-auth.decorator';
import { RequiredScopes } from '../auth/scopes.decorator';
import { AuthContext, Scope } from '../auth/auth.types';
import { ApprovalService } from './approval.service';
import { CreateApprovalRequestDto } from './dto/create-approval-request.dto';
import { ApproveDto, CancelDto, RejectDto } from './dto/decision.dto';
import { ListApprovalRequestsDto } from './dto/list-approval-requests.dto';
import {
  ApprovalResponseDto,
  PaginatedResponse,
} from './dto/approval-response.dto';

@ApiTags('approval-requests')
@ApiSecurity('auth-context')
@ApiResponse({ status: 401, description: 'Missing / invalid X-Auth-Context' })
@ApiResponse({ status: 403, description: 'Wrong workspace or missing scope' })
@Controller('api/v1/workspaces/:workspace_id/approval-requests')
@UseGuards(AuthGuard)
export class ApprovalController {
  constructor(private readonly service: ApprovalService) {}

  @Post()
  @RequiredScopes(Scope.CREATE)
  @ApiOperation({ summary: 'Create an approval request' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Repeat-safe key; a replay returns the original request',
  })
  @ApiResponse({ status: 201, type: ApprovalResponseDto })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateApprovalRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<ApprovalResponseDto> {
    const entity = await this.service.create(auth, dto, idempotencyKey ?? null);
    return ApprovalResponseDto.from(entity);
  }

  @Get()
  @RequiredScopes(Scope.READ)
  @ApiOperation({ summary: 'List approval requests in the workspace' })
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListApprovalRequestsDto,
  ): Promise<PaginatedResponse<ApprovalResponseDto>> {
    const { items, total } = await this.service.list(auth, query);
    return {
      items: items.map(ApprovalResponseDto.from),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  @Get(':request_id')
  @RequiredScopes(Scope.READ)
  @ApiOperation({ summary: 'Get a single approval request' })
  @ApiResponse({ status: 404, description: 'Not found in this workspace' })
  async getOne(
    @CurrentAuth() auth: AuthContext,
    @Param('request_id', ParseUUIDPipe) id: string,
  ): Promise<ApprovalResponseDto> {
    return ApprovalResponseDto.from(await this.service.getOne(auth, id));
  }

  @Post(':request_id/approve')
  @HttpCode(HttpStatus.OK)
  @RequiredScopes(Scope.DECIDE)
  @ApiOperation({ summary: 'Approve a pending request' })
  @ApiResponse({ status: 409, description: 'Already in a final state' })
  async approve(
    @CurrentAuth() auth: AuthContext,
    @Param('request_id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveDto,
  ): Promise<ApprovalResponseDto> {
    return ApprovalResponseDto.from(
      await this.service.approve(auth, id, dto.comment),
    );
  }

  @Post(':request_id/reject')
  @HttpCode(HttpStatus.OK)
  @RequiredScopes(Scope.DECIDE)
  @ApiOperation({ summary: 'Reject a pending request' })
  @ApiResponse({ status: 409, description: 'Already in a final state' })
  async reject(
    @CurrentAuth() auth: AuthContext,
    @Param('request_id', ParseUUIDPipe) id: string,
    @Body() dto: RejectDto,
  ): Promise<ApprovalResponseDto> {
    return ApprovalResponseDto.from(
      await this.service.reject(auth, id, dto.reason),
    );
  }

  @Post(':request_id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequiredScopes(Scope.CANCEL)
  @ApiOperation({ summary: 'Cancel a pending request' })
  @ApiResponse({ status: 409, description: 'Already in a final state' })
  async cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('request_id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
  ): Promise<ApprovalResponseDto> {
    return ApprovalResponseDto.from(
      await this.service.cancel(auth, id, dto.reason),
    );
  }
}
