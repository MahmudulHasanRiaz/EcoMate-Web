import { IsOptional, IsString, IsEmail } from 'class-validator';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  // Register completion after BA sign-up (Phase 3): username is a
  // profile field BA does not own, completed via PUT /auth/me.
  @IsOptional()
  @IsString()
  username?: string;
}
