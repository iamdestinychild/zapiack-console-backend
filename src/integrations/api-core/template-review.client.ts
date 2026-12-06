import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AdminConfig } from '../../common/config/configuration';

/** A template as api-core presents it to a reviewer. */
export interface ApiCoreTemplate {
  id: string;
  templateId: string;
  name: string;
  slug: string;
  category: string;
  subject: string | null;
  projectId: string;
  variables: unknown;
  status: string;
  rejectionReason: string | null;
  reviewNotes: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  accountId?: string;
  project?: { id: string; name: string } | null;
  /** Only on the single-template read: the rendered body, from S3. */
  html?: string | null;
}

/** One row of the marketplace catalogue: a listing as staff manage it. */
export interface ApiCoreCatalogRow {
  key: string;
  slug: string;
  channel: 'push' | 'sms' | 'whatsapp' | 'website';
  kind: string;
  title: string;
  category: string;
  source: 'zapiack' | 'community';
  authorName: string;
  hidden: boolean;
  featured: boolean;
  copies: number;
  rating: { average: number | null; count: number };
}

/** A customer's marketplace listing as api-core presents it to a reviewer. */
export interface ApiCoreMarketplaceListing {
  id: string;
  slug: string;
  channel: 'push' | 'sms' | 'whatsapp' | 'email';
  /** template, preset or block (push designs copied as a starting point). */
  kind: string;
  title: string;
  description: string;
  category: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  rejectionReason: string | null;
  authorName: string;
  projectId: string;
  accountId: string;
  sourceId: string | null;
  /** What gets copied: a push design, an SMS text or WhatsApp components. */
  content: unknown;
  sample: unknown;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  variables?: { name: string; type: string }[];
}

/** A row of api-core's billing markets table: how one country's new accounts are set up. */
export interface ApiCoreBillingMarket {
  id: string;
  /** The owner's country, or `*` for every country without a row of its own. */
  countryCode: string;
  currency: string;
  welcomeBonusEnabled: boolean;
  /** The bonus in `currency`, as a decimal string. Null follows the environment default. */
  welcomeBonusAmount: string | null;
  /** What a new account would really get: the amount, the environment default, or 0 when it is off. */
  effectiveWelcomeBonus?: string;
  note: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A request to join the Voice & Video pilot, as api-core holds it, with who asked. */
export interface ApiCoreCallsAccess {
  id: string;
  accountId: string;
  feature: string;
  /** REQUESTED, APPROVED or DECLINED. */
  status: string;
  useCase: string | null;
  expectedUse: string | null;
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  note: string | null;
  account: {
    id: string;
    countryCode: string;
    owner: { email: string; displayName: string | null };
  } | null;
}

/** A row of api-core's service availability table. */
export interface ApiCoreAvailabilityRule {
  id: string;
  accountCountry: string;
  service: string;
  destinationCountry: string;
  /** TRANSACTIONAL or PROMOTIONAL, or `*` for every kind of message. */
  messageType: string;
  enabled: boolean;
  note: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiCoreAvailabilityChange {
  accountCountry: string;
  service: string;
  destinationCountry: string;
  messageType?: string;
  enabled: boolean;
  note?: string;
  updatedBy: string;
}

/**
 * api-core's template review routes (`/v1/admin/templates/*`).
 *
 * Template review stays in api-core because that is where a decision has to be made
 * correctly: it enforces the lifecycle, reads the body from S3, and tells the
 * customer's open dashboard that their template changed. admin-core adds who may
 * review, an audit trail and the request shape the console wants.
 *
 * These routes are guarded by a shared key sent as `x-admin-key`, not by the signed
 * service token the other api-core calls use. The key is never logged and never
 * appears in an error message returned to the console.
 */
export interface PlanAccessList {
  planId: string;
  isPublic: boolean;
  accounts: {
    accountId: string;
    email: string;
    name: string | null;
    grantedBy: string;
    note: string | null;
    createdAt: string;
  }[];
}

@Injectable()
export class TemplateReviewClient {
  private readonly logger = new Logger(TemplateReviewClient.name);
  private readonly cfg: AdminConfig['apiCore'];

  constructor(config: ConfigService<{ admin: AdminConfig }, true>) {
    this.cfg = config.get('admin', { infer: true }).apiCore;
  }

  get configured(): boolean {
    return Boolean(this.cfg.adminKey && this.cfg.adminBaseUrl);
  }

  /** One status at a time: that is what api-core's queue accepts. */
  queue(status: string): Promise<ApiCoreTemplate[]> {
    return this.call<ApiCoreTemplate[]>(
      'GET',
      `/admin/templates/queue?status=${encodeURIComponent(status)}`,
    );
  }

  get(id: string): Promise<ApiCoreTemplate> {
    return this.call<ApiCoreTemplate>(
      'GET',
      `/admin/templates/${encodeURIComponent(id)}`,
    );
  }

  /** `reviewer` is recorded on the template as who decided. */
  decide(
    id: string,
    reviewer: string,
    input: { approve: boolean; reason?: string },
  ): Promise<ApiCoreTemplate> {
    return this.call<ApiCoreTemplate>(
      'POST',
      `/admin/templates/${encodeURIComponent(id)}/decision?reviewer=${encodeURIComponent(reviewer)}`,
      input,
    );
  }

  /**
   * Asks api-core to write the letters to the networks for a sender-ID application, from what it already holds. api-core
   * writes them only when nothing a letter needs is missing, and answers with what is when something is.
   */
  generateSenderIdLetters(
    applicationId: string,
    force = false,
  ): Promise<{
    generated: boolean;
    reason: 'MISSING_FIELDS' | 'ALREADY_HAVE_LETTERS' | null;
    missing: string[];
    networks: string[];
  }> {
    return this.call(
      'POST',
      `/admin/sender-ids/${encodeURIComponent(applicationId)}/letters`,
      { force },
    );
  }

  /**
   * A customer paid outside the app. api-core puts the payment in their wallet, pays the plan from it and starts the
   * subscription, all in one transaction. The bank reference makes a repeat harmless.
   */
  recordPlanPayment(
    accountId: string,
    input: {
      planId: string;
      amountReceivedNgn: string;
      reference: string;
      reason: string;
      recordedBy: string;
    },
  ): Promise<{
    alreadyApplied: boolean;
    subscriptionId?: string;
    creditReference: string;
    credited?: string;
    charged?: string;
    currentPeriodEnd?: string;
  }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/plan-payment`,
      input,
    );
  }

  /**
   * Charges the plan to the card the customer has on file. The plan starts when the card payment clears, so the answer is a
   * payment reference rather than a subscription.
   */
  chargePlanToCard(
    accountId: string,
    input: { planId: string },
  ): Promise<{
    message?: string;
    success?: boolean;
    paidWith?: string;
    reference?: string;
  }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/plan-card`,
      input,
    );
  }

  /**
   * Moves a customer who already has a running plan onto another, paid from their wallet. An upgrade charges the difference
   * (less the unused part of the old plan); a downgrade is scheduled for the end of the period and charges nothing. The
   * key makes a repeat return what was done the first time.
   */
  changePlanFromWallet(
    accountId: string,
    input: {
      planId: string;
      reason: string;
      recordedBy: string;
      idempotencyKey: string;
    },
  ): Promise<{
    alreadyApplied: boolean;
    direction: 'UPGRADE' | 'DOWNGRADE';
    subscriptionId?: string;
    charged?: string;
    creditApplied?: string;
    currentPeriodEnd?: string;
    effectiveAt?: string;
  }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/plan-change`,
      input,
    );
  }

  /**
   * Puts any plan on an account at no charge, replacing what it has on that product. `months` limits the gift; left out, it
   * lasts until staff end it. A private plan is opened to the account at the same time.
   */
  grantPlan(
    accountId: string,
    input: {
      planId: string;
      months?: number;
      reason: string;
      recordedBy: string;
    },
  ): Promise<{
    alreadyApplied: boolean;
    subscriptionId: string;
    replaced?: string | null;
    currentPeriodEnd?: string;
    complimentaryUntil?: string | null;
  }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/plan-grant`,
      input,
    );
  }

  /** The accounts a private plan is open to. */
  listPlanAccess(planId: string): Promise<PlanAccessList> {
    return this.call(
      'GET',
      `/admin/plans/${encodeURIComponent(planId)}/access`,
    );
  }

  /** Lets accounts into a private plan. Idempotent: one already in stays in. */
  allowPlanAccess(
    planId: string,
    input: { accountIds: string[]; recordedBy: string; note?: string },
  ): Promise<PlanAccessList> {
    return this.call(
      'PUT',
      `/admin/plans/${encodeURIComponent(planId)}/access`,
      input,
    );
  }

  removePlanAccess(planId: string, accountId: string): Promise<PlanAccessList> {
    return this.call(
      'DELETE',
      `/admin/plans/${encodeURIComponent(planId)}/access/${encodeURIComponent(accountId)}`,
    );
  }

  /** Ends the customer's login at once. Their data and API keys are untouched. */
  forceLogout(accountId: string): Promise<{ revokedSessions: number }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/force-logout`,
      {},
    );
  }

  /** Clears the rate-limit counters held for the account, its owner and its projects. */
  resetRateLimits(
    accountId: string,
  ): Promise<{ reset: true; cleared: number }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/reset-rate-limits`,
      {},
    );
  }

  /** Adds to or charges a wallet by hand. The key makes a repeat return what was done the first time. */
  adjustBalance(
    accountId: string,
    input: {
      direction: 'CREDIT' | 'DEBIT';
      amount: string;
      reason: string;
      idempotencyKey: string;
      recordedBy: string;
    },
  ): Promise<{
    alreadyApplied: boolean;
    transactionId: string;
    balanceAfter: string | null;
  }> {
    return this.call(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/balance-adjustment`,
      input,
    );
  }

  // --------------------------------------------------------------- marketplace

  /** Customers' marketplace listings in one status, oldest first while they wait. */
  marketplaceQueue(status: string): Promise<ApiCoreMarketplaceListing[]> {
    return this.call(
      'GET',
      `/admin/marketplace/queue?status=${encodeURIComponent(status)}`,
    );
  }

  marketplaceListing(id: string): Promise<ApiCoreMarketplaceListing> {
    return this.call('GET', `/admin/marketplace/${encodeURIComponent(id)}`);
  }

  /** Approves a waiting listing, or rejects one (waiting or live) with a reason the customer sees. */
  decideMarketplace(
    id: string,
    reviewer: string,
    input: { approve: boolean; reason?: string },
  ): Promise<ApiCoreMarketplaceListing> {
    return this.call(
      'POST',
      `/admin/marketplace/${encodeURIComponent(id)}/decision?reviewer=${encodeURIComponent(reviewer)}`,
      input,
    );
  }

  /** Every listing in the marketplace, hidden ones too: Zapiack's own and the community's. */
  marketplaceCatalog(
    channel?: string,
    q?: string,
  ): Promise<{ counts: Record<string, number>; data: ApiCoreCatalogRow[] }> {
    const params = new URLSearchParams();
    if (channel) params.set('channel', channel);
    if (q) params.set('q', q);
    return this.call('GET', `/admin/marketplace/catalog?${params.toString()}`);
  }

  /** Hides, shows or features one listing. */
  setMarketplaceOverride(
    channel: string,
    slug: string,
    reviewer: string,
    input: { hidden?: boolean; featured?: boolean },
  ): Promise<{
    key: string;
    before: { hidden: boolean; featured: boolean };
    after: { hidden: boolean; featured: boolean };
  }> {
    return this.call(
      'PUT',
      `/admin/marketplace/catalog/${encodeURIComponent(channel)}/${encodeURIComponent(slug)}?reviewer=${encodeURIComponent(reviewer)}`,
      input,
    );
  }

  // -------------------------------------------------------------- Voice & Video pilot

  listCallsAccess(status?: string): Promise<ApiCoreCallsAccess[]> {
    return this.call(
      'GET',
      `/admin/calls-access${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    );
  }

  decideCallsAccess(
    accountId: string,
    decision: 'approve' | 'decline',
    input: { note?: string; decidedBy?: string },
  ): Promise<ApiCoreCallsAccess> {
    return this.call(
      'POST',
      `/admin/calls-access/${encodeURIComponent(accountId)}/${decision}`,
      input,
    );
  }

  // -------------------------------------------------------------- availability

  listAvailability(): Promise<ApiCoreAvailabilityRule[]> {
    return this.call('GET', '/admin/service-availability');
  }

  setAvailability(
    input: ApiCoreAvailabilityChange,
  ): Promise<ApiCoreAvailabilityRule> {
    return this.call('PUT', '/admin/service-availability', input);
  }

  /** Several changes together, applied all or nothing. Answers with every rule as it stands afterwards. */
  changeAvailability(input: {
    upserts: ApiCoreAvailabilityChange[];
    deleteIds: string[];
  }): Promise<ApiCoreAvailabilityRule[]> {
    return this.call('POST', '/admin/service-availability/bulk', input);
  }

  deleteAvailability(id: string): Promise<ApiCoreAvailabilityRule> {
    return this.call(
      'DELETE',
      `/admin/service-availability/${encodeURIComponent(id)}`,
    );
  }

  // ------------------------------------------------------------ billing markets

  listBillingMarkets(): Promise<ApiCoreBillingMarket[]> {
    return this.call('GET', '/admin/billing-markets');
  }

  setBillingMarket(input: {
    countryCode: string;
    currency: string;
    welcomeBonusEnabled: boolean;
    welcomeBonusAmount?: number | null;
    note?: string;
    updatedBy: string;
  }): Promise<ApiCoreBillingMarket> {
    return this.call('PUT', '/admin/billing-markets', input);
  }

  deleteBillingMarket(id: string): Promise<ApiCoreBillingMarket> {
    return this.call(
      'DELETE',
      `/admin/billing-markets/${encodeURIComponent(id)}`,
    );
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    if (!this.configured) {
      throw new ServiceUnavailableException(
        'Template review is not configured: set API_CORE_ADMIN_KEY on admin-core.',
      );
    }

    const url = `${this.cfg.adminBaseUrl.replace(/\/$/, '')}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          accept: 'application/json',
          'x-admin-key': this.cfg.adminKey,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      // The URL carries no secret, but the cause might name the host: log it here, say
      // only that api-core could not be reached to the caller.
      this.logger.error(
        `api-core ${method} ${path.split('?')[0]} failed: ${(err as Error).name}`,
      );
      throw new ServiceUnavailableException('Could not reach api-core');
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    const payload = text ? safeJson(text) : null;

    if (response.ok) return payload as T;

    const message =
      (payload as { message?: string | string[] } | null)?.message ??
      `api-core answered ${response.status}`;
    const detail = Array.isArray(message) ? message.join('; ') : message;

    if (response.status === 404) throw new NotFoundException(detail);
    if (response.status === 400) throw new BadRequestException(detail);
    if (response.status === 409) throw new ConflictException(detail);
    // 401 and 403 mean the shared key is wrong or unset on the api-core side. That is
    // an operator's problem, not the reviewer's, and the console should not see the
    // product's wording about credentials.
    if (response.status === 401 || response.status === 403) {
      this.logger.error(
        `api-core refused the admin key (${response.status}); check API_CORE_ADMIN_KEY matches ADMIN_API_KEY`,
      );
      throw new BadGatewayException(
        'api-core rejected admin-core’s credentials for template review',
      );
    }
    this.logger.error(
      `api-core ${method} ${path.split('?')[0]} answered ${response.status}`,
    );
    throw new BadGatewayException('api-core could not complete the request');
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
