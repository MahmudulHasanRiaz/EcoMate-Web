import { Allow, IsIn, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class DemoProvisionDto {
  /** Feature keys to open, or '*' for everything. Defaults to '*'. */
  @IsOptional()
  @Allow()
  features?: string[] | '*';

  @IsOptional()
  @IsIn(['all', 'none', 'custom'])
  preset?: 'all' | 'none' | 'custom';

  /** Demo length in days (1–365). Defaults to 30. */
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(365)
  days?: number;
}
