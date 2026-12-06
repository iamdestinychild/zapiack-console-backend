import type {
  AuditEntry,
  AuditService,
} from '../../common/audit/audit.service';
import type { StaffPrincipal } from '../../common/auth/staff-principal';
import type {
  ApiCoreCallsAccess,
  TemplateReviewClient,
} from '../../integrations/api-core/template-review.client';
import { CallsAccessService } from './calls-access.service';

const actor: StaffPrincipal = {
  id: 'staff-1',
  email: 'ops@zapiack.com',
  name: 'Ops Staff',
  roleId: 'role-1',
  roleKey: 'ops',
  permissions: ['calls.access'],
  sessionId: 'session-1',
  sessionEpoch: 1,
};

const row = (over: Partial<ApiCoreCallsAccess> = {}): ApiCoreCallsAccess => ({
  id: 'r1',
  accountId: '6f2d3c1e-0000-4000-8000-000000000001',
  feature: 'CALLS',
  status: 'REQUESTED',
  useCase: 'In-app video consultations',
  expectedUse: '50 calls a day',
  requestedAt: new Date(0).toISOString(),
  decidedAt: null,
  decidedBy: null,
  note: null,
  account: null,
  ...over,
});

function build(existing: ApiCoreCallsAccess[]) {
  const decided: Array<{ id: string; decision: string; input: unknown }> = [];
  const audit: AuditEntry[] = [];
  const apiCore = {
    listCallsAccess: () => Promise.resolve(existing),
    decideCallsAccess: (
      id: string,
      decision: 'approve' | 'decline',
      input: { note?: string },
    ) => {
      decided.push({ id, decision, input });
      return Promise.resolve(
        row({
          accountId: id,
          status: decision === 'approve' ? 'APPROVED' : 'DECLINED',
          note: input.note ?? null,
        }),
      );
    },
  } as unknown as TemplateReviewClient;
  const auditSvc = {
    record: (e: AuditEntry) => Promise.resolve(void audit.push(e)),
  } as unknown as AuditService;
  return { svc: new CallsAccessService(apiCore, auditSvc), decided, audit };
}

describe('CallsAccessService', () => {
  it('approves, records who decided, and audits the change with the reason', async () => {
    const { svc, decided, audit } = build([row()]);
    const out = await svc.decide(actor, row().accountId, 'approve', {
      reason: 'Real business, small load',
    });
    expect(out.status).toBe('APPROVED');
    expect(decided).toEqual([
      {
        id: row().accountId,
        decision: 'approve',
        input: { note: undefined, decidedBy: 'ops@zapiack.com' },
      },
    ]);
    expect(audit[0]).toMatchObject({
      action: 'calls.access.approved',
      targetType: 'account',
      targetId: row().accountId,
      reason: 'Real business, small load',
      before: { status: 'REQUESTED' },
      after: { status: 'APPROVED' },
    });
  });

  it('sends the customer note only when declining', async () => {
    const { svc, decided } = build([row()]);
    await svc.decide(actor, row().accountId, 'decline', {
      reason: 'No capacity this month',
      customerNote: 'We are at capacity; we will write in January.',
    });
    await svc.decide(actor, row().accountId, 'approve', {
      reason: 'Capacity freed up',
      customerNote: 'ignored',
    });
    expect((decided[0].input as { note?: string }).note).toBe(
      'We are at capacity; we will write in January.',
    );
    expect((decided[1].input as { note?: string }).note).toBeUndefined();
  });

  it('audits a grant to an account that never asked as coming from NONE', async () => {
    const { svc, audit } = build([]);
    await svc.decide(actor, '6f2d3c1e-0000-4000-8000-000000000002', 'approve', {
      reason: 'Friends and family pilot',
    });
    expect(audit[0].before).toEqual({ status: 'NONE' });
  });
});
