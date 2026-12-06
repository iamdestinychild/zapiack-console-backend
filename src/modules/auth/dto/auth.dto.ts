import {
  IsEmail,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RequestCodeDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class VerifyCodeDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @Length(6, 6)
  code!: string;
}

/** A WebAuthn answer from the browser, with the id of the challenge it answers. */
export class PasskeyDto {
  @IsString()
  @MaxLength(100)
  challengeId!: string;

  @IsObject()
  response!: any;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
}

export class AcceptInviteDto {
  @IsString()
  @MaxLength(512)
  token!: string;
}

export class StartImpersonationDto {
  @IsString()
  accountId!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsString()
  ticketRef?: string;
}
