import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentStaff,
  Idempotent,
  RequirePermissions,
} from '../../common/auth/decorators';
import type { StaffPrincipal } from '../../common/auth/staff-principal';
import { CallsAccessService } from './calls-access.service';
import {
  DecideCallsAccessDto,
  ListCallsAccessDto,
} from './dto/calls-access.dto';

@Controller('calls-access')
@RequirePermissions('calls.access')
export class CallsAccessController {
  constructor(private readonly access: CallsAccessService) {}

  /** Requests to join the Voice & Video pilot, newest first. `?status=REQUESTED` for the ones waiting. */
  @Get()
  list(@Query() q: ListCallsAccessDto) {
    return this.access.list(q.status);
  }

  @Post(':accountId/approve')
  @Idempotent()
  approve(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: DecideCallsAccessDto,
  ) {
    return this.access.decide(staff, accountId, 'approve', dto);
  }

  @Post(':accountId/decline')
  @Idempotent()
  decline(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: DecideCallsAccessDto,
  ) {
    return this.access.decide(staff, accountId, 'decline', dto);
  }
}
