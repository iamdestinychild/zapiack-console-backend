import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ReasonDto } from '../../../common/dto/common.dto';

export class ListCallsAccessDto {
  @IsOptional()
  @IsIn(['REQUESTED', 'APPROVED', 'DECLINED'])
  status?: string;
}

export class DecideCallsAccessDto extends ReasonDto {
  /** Shown to the customer when declining: what to tell them, and what would change the answer. Not used for approvals. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customerNote?: string;
}
