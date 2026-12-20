import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsOptional, IsString, Length, Matches } from 'class-validator';
import { roleEnum, type Role } from '../db/schema';

export class RegisterDto {
  @ApiProperty({ example: 'ahmed@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @Length(8, 128)
  password!: string;

  @ApiProperty({ example: 'Ahmed Mohamed' })
  @IsString()
  @Length(2, 80)
  fullName!: string;

  @ApiProperty({ required: false, example: '+201012345678' })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9\s-]{7,20}$/)
  phone?: string;

  /**
   * Self-service roles. CUSTOMER is active immediately; OWNER and RIDER
   * start as PENDING_APPROVAL until an admin approves them. ADMIN can
   * never be self-registered.
   */
  @ApiProperty({ enum: ['CUSTOMER', 'OWNER', 'RIDER'], required: false })
  @IsOptional()
  @IsEnum(roleEnum.enumValues)
  role?: Role;
}

export class LoginDto {
  @ApiProperty({ example: 'ahmed@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 128)
  password!: string;
}
