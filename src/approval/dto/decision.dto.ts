import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ApproveDto {
  @ApiPropertyOptional({ example: 'Approved' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class RejectDto {
  @ApiProperty({ example: 'Brand tone is wrong' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason: string;
}

export class CancelDto {
  @ApiProperty({ example: 'Draft was removed' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason: string;
}
