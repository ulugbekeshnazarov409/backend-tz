import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SourceType } from '../enums';

export class CreateApprovalRequestDto {
  @ApiProperty({ enum: SourceType, example: SourceType.PUBLICATION })
  @IsEnum(SourceType)
  sourceType: SourceType;

  @ApiProperty({
    example: 'pub_123',
    description: 'External source identifier',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  sourceId: string;

  @ApiProperty({ example: 'Instagram reel draft' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  title: string;

  @ApiPropertyOptional({ example: 'Needs final approval' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiProperty({
    type: [String],
    example: ['usr_1', 'usr_2'],
    description: 'External reviewer user identifiers',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  reviewerUserIds: string[];
}
