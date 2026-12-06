import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNumberString,
  IsOptional,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { RiskFlagType, RiskSeverity } from '../../../generated/admin/client';
import { AccountStatus } from '../../../generated/zapiack/client';
import { BooleanQuery } from '../../../common/dto/query-transforms';
import {
  CursorPageDto,
  DateRangePageDto,
  ReasonDto,
} from '../../../common/dto/common.dto';

export class SearchCustomersDto extends CursorPageDto {
  /** Matched against email, phone, business name, account id, API key prefix or sender ID. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @BooleanQuery()
  @IsBoolean()
  flaggedOnly?: boolean;
}

export const CUSTOMER_SEGMENTS = [
  'all',
  'active',
  'paying',
  'free',
  'flagged',
  'suspended',
] as const;

/** The dashboard's customer table: numbered pages, so it pages by offset, not cursor. */
export class CustomersTableDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 6;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  /** The list's tabs; `all` is the same as leaving it out. */
  @IsOptional()
  @IsIn(CUSTOMER_SEGMENTS)
  segment?: (typeof CUSTOMER_SEGMENTS)[number];

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  country?: string;

  /** Accounts holding an active subscription on this channel. */
  @IsOptional()
  @IsString()
  channel?: string;
}

export class CustomerUsageDto extends DateRangePageDto {
  @IsOptional()
  @IsString()
  channel?: string;
}

/** The ledger tab filters by transaction type. */
export class LedgerQueryDto extends DateRangePageDto {
  @IsOptional()
  @IsIn(['CREDIT', 'DEBIT', 'REFUND'])
  type?: 'CREDIT' | 'DEBIT' | 'REFUND';
}

export class SuspendCustomerDto extends ReasonDto {}

/** Any state in the product's account lifecycle. */
export class SetAccountStatusDto extends ReasonDto {
  @IsEnum(AccountStatus)
  status!: AccountStatus;
}

export class SetApiKeyActiveDto extends ReasonDto {
  @IsString()
  apiKeyId!: string;

  @IsBoolean()
  isActive!: boolean;
}

export class ArchiveProjectDto extends ReasonDto {
  @IsString()
  projectId!: string;
}

/** A customer paid outside the app and their plan has to be started by hand. */
export class PlanPaymentDto extends ReasonDto {
  @IsString()
  planId!: string;

  /** What actually arrived, in naira, as a decimal string. "0" charges the plan to what the wallet already holds. */
  @IsNumberString()
  amountReceivedNgn!: string;

  /** The bank's reference for the transfer. Repeating one changes nothing. */
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  reference!: string;
}

export class PlanCardDto extends ReasonDto {
  @IsString()
  planId!: string;
}

export class ChangePlanDto extends ReasonDto {
  @IsString()
  planId!: string;
}

/** A plan put on an account at no charge. */
export class GrantPlanDto extends ReasonDto {
  @IsString()
  planId!: string;

  /** How many months the gift lasts, then normal billing takes over. Leave out to give it until staff end it. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  months?: number;
}

export class RevokeKeyDto extends ReasonDto {
  @IsString()
  apiKeyId!: string;
}

/** PII reveal is permissioned, reason-bound and audited field by field. */
export class RevealPiiDto extends ReasonDto {
  @IsArray()
  @IsIn(['email', 'phone', 'ip', 'users', 'kyc'], { each: true })
  fields!: ('email' | 'phone' | 'ip' | 'users' | 'kyc')[];
}

export class CreateNoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}

export class CreateRiskFlagDto extends ReasonDto {
  // Validated against the same enum the database column uses, so the two cannot drift.
  @IsEnum(RiskFlagType)
  type!: RiskFlagType;

  @IsEnum(RiskSeverity)
  severity!: RiskSeverity;

  @IsString()
  @MaxLength(500)
  summary!: string;
}

export class CreditAdjustmentDto extends ReasonDto {
  @IsIn(['CREDIT', 'DEBIT'])
  direction!: 'CREDIT' | 'DEBIT';

  /** Naira as a decimal string; money never travels as a float. */
  @IsNumberString({ no_symbols: false })
  amountNgn!: string;
}
