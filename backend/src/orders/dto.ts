import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class OrderItemDto {
  @ApiProperty({ required: false, example: 'item_101' })
  @IsOptional()
  @IsString()
  menuItemId?: string;

  @ApiProperty({ required: false, example: 'cg-1' })
  @IsOptional()
  @IsString()
  offerId?: string;

  @ApiProperty({ example: 2, minimum: 1, maximum: 50 })
  @IsInt()
  @Min(1)
  @Max(50)
  quantity!: number;

  @ApiProperty({ required: false, example: { drink: 'Cola' } })
  @IsOptional()
  @IsObject()
  options?: Record<string, unknown>;

  @ApiProperty({ required: false, type: [String], description: 'Selected add-on option ids' })
  @IsOptional()
  @IsArray()
  addonOptionIds?: string[];
}

export class CreateOrderDto {
  @ApiProperty({ example: 'rest_1' })
  @IsString()
  restaurantId!: string;

  @ApiProperty({ type: [OrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items!: OrderItemDto[];

  @ApiProperty({ example: '12 Nile St, Zamalek' })
  @IsString()
  @Length(5, 300)
  address!: string;

  @ApiProperty({ example: '+201012345678' })
  @IsString()
  @Length(7, 20)
  phone!: string;

  @ApiProperty({ enum: ['card', 'wallet', 'cash', 'fawry'] })
  @IsEnum(['card', 'wallet', 'cash', 'fawry'])
  paymentMethod!: 'card' | 'wallet' | 'cash' | 'fawry';

  @ApiProperty({ required: false, example: 'WELCOME10' })
  @IsOptional()
  @IsString()
  promoCode?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  notes?: string;
}

export class UpdateOrderStatusDto {
  @ApiProperty({
    enum: ['placed', 'confirmed', 'preparing', 'ready_for_pickup', 'on_the_way', 'delivered', 'cancelled'],
  })
  @IsEnum(['placed', 'confirmed', 'preparing', 'ready_for_pickup', 'on_the_way', 'delivered', 'cancelled'])
  status!: string;
}

export class ApplyPromoDto {
  @ApiProperty({ example: 'WELCOME10' })
  @IsString()
  code!: string;

  /** Cart subtotal in EGP, as the frontend sends it. Re-validated at checkout. */
  @ApiProperty({ example: 250 })
  @IsNumber()
  @Min(0)
  cartTotal!: number;
}

export class ApplyOffersDto {
  @ApiProperty({ example: [{ offerId: 'cg-1', quantity: 1 }] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  cart!: OrderItemDto[];
}
