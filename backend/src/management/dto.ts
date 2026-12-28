import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsObject, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class MenuItemDto {
  @ApiProperty() @IsString() @Length(2, 120) name!: string;
  @ApiProperty({ example: 85 }) @IsNumber() @Min(0) price!: number;
  @ApiProperty({ example: 'Mains' }) @IsString() @Length(2, 60) category!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() desc?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() image?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() isAvailable?: boolean;
  @ApiProperty({ required: false, minimum: 0, maximum: 90 }) @IsOptional() @IsInt() @Min(0) @Max(90) discountPercent?: number;
  @ApiProperty({ required: false, type: [String] }) @IsOptional() @IsArray() addonGroupIds?: string[];
}

export class OfferDto {
  @ApiProperty() @IsString() @Length(2, 120) name!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() description?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() image?: string;
  @ApiProperty() @IsNumber() @Min(0) originalPrice!: number;
  @ApiProperty() @IsNumber() @Min(0) discountedPrice!: number;
  @ApiProperty({ required: false, type: [String] }) @IsOptional() items?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsObject() options?: Record<string, unknown>;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateRestaurantDto {
  @ApiProperty() @IsString() @Length(2, 120) name!: string;
  @ApiProperty() @IsString() @Length(2, 60) cuisine!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() description?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() area?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() lat?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() lng?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() image?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() logo?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) minOrder?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) deliveryFee?: number;
  @ApiProperty({ required: false, enum: ['platform', 'own', 'hybrid'] }) @IsOptional() @IsEnum(['platform', 'own', 'hybrid']) deliveryMode?: 'platform' | 'own' | 'hybrid';
}

export class UpdateRestaurantDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() name?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() image?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() logo?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() area?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() description?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() isOpen?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) minOrder?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) deliveryFee?: number;
  @ApiProperty({ required: false, enum: ['platform', 'own', 'hybrid'] }) @IsOptional() @IsEnum(['platform', 'own', 'hybrid']) deliveryMode?: 'platform' | 'own' | 'hybrid';
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(1) deliveryTimeMin?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(1) deliveryTimeMax?: number;
}

export class AssignOwnerDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() ownerId?: string;
  @ApiProperty({ required: false, example: 'owner@mazboot.local' }) @IsOptional() @IsString() email?: string;
}

export class SetUserStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'PENDING_APPROVAL', 'SUSPENDED'] })
  @IsEnum(['ACTIVE', 'PENDING_APPROVAL', 'SUSPENDED'])
  status!: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED';
}

export class SetRestaurantStatusDto {
  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'SUSPENDED'] })
  @IsEnum(['PENDING', 'APPROVED', 'SUSPENDED'])
  status!: 'PENDING' | 'APPROVED' | 'SUSPENDED';
}

export class ReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) rating!: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Length(0, 1000) comment?: string;
}

export class RatingDto {
  @ApiProperty() @IsString() orderId!: string;
  @ApiProperty({ enum: ['restaurant', 'rider', 'food'] })
  @IsEnum(['restaurant', 'rider', 'food'])
  target!: 'restaurant' | 'rider' | 'food';
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) score!: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Length(0, 1000) comment?: string;
}

export class AddonOptionDto {
  @ApiProperty() @IsString() @Length(1, 80) name!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) priceDelta?: number;
}

export class AddonGroupDto {
  @ApiProperty() @IsString() @Length(2, 80) name!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() isRequired?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(0) @Max(10) minSelect?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(1) @Max(20) maxSelect?: number;
  @ApiProperty({ type: [AddonOptionDto] }) @IsArray() options!: AddonOptionDto[];
}

export class UploadImageDto {
  @ApiProperty({ description: 'data:image/png;base64,... (max ~2MB)' }) @IsString() dataUrl!: string;
}

export class SubscribeDto {
  @ApiProperty({ example: 'pro' }) @IsString() planId!: string;
}

export class AssignRiderDto {
  @ApiProperty({ example: 'rider@mazboot.local' }) @IsString() email!: string;
}
