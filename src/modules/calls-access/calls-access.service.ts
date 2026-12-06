import { Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import type { StaffPrincipal } from '../../common/auth/staff-principal';
import { TemplateReviewClient } from '../../integrations/api-core/template-review.client';
import { DecideCallsAccessDto } from './dto/calls-access.dto';

/**
 * Voice & Video is in pilot beta: accounts ask for it in the dashboard and staff let them in once the media servers have room. The
 * requests live with the product (api-core refuses everyone else); this adds who may decide and the audit trail.
 */
@Injectable()
export class CallsAccessService {
  constructor(
    private readonly apiCore: TemplateReviewClient,
    private readonly audit: AuditService,
  ) {}

  list(status?: string) {
    return this.apiCore.listCallsAccess(status);
  }

  async decide(
    actor: StaffPrincipal,
    accountId: string,
    decision: 'approve' | 'decline',
    dto: DecideCallsAccessDto,
  ) {
    const [before] = (await this.apiCore.listCallsAccess()).filter(
      (r) => r.accountId === accountId,
    );
    const after = await this.apiCore.decideCallsAccess(accountId, decision, {
      note: decision === 'decline' ? dto.customerNote : undefined,
      decidedBy: actor.email,
    });
    await this.audit.record({
      actor,
      action: `calls.access.${decision === 'approve' ? 'approved' : 'declined'}`,
      targetType: 'account',
      targetId: accountId,
      reason: dto.reason,
      before: { status: before?.status ?? 'NONE' },
      after: { status: after.status, note: after.note },
    });
    return after;
  }
}
