import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import { RiderService } from './rider.service';

class DeliveryStatusDto {
  @ApiProperty({ enum: ['picked_up', 'delivered'] })
  @IsEnum(['picked_up', 'delivered'])
  status!: 'picked_up' | 'delivered';
}

class LocationDto {
  @ApiProperty({ example: 30.0609 }) @IsNumber() @Min(-90) @Max(90) lat!: number;
  @ApiProperty({ example: 31.2194 }) @IsNumber() @Min(-180) @Max(180) lng!: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() orderId?: string;
}

class RiderProfileDto {
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() isAvailable?: boolean;
  @ApiProperty({ required: false, minimum: 1, maximum: 10 })
  @IsOptional() @IsInt() @Min(1) @Max(10) maxActiveOrders?: number;
}

@ApiTags('rider')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('RIDER')
@Controller('rider')
export class RiderController {
  constructor(private readonly rider: RiderService) {}

  @Get('deliveries/available')
  available(@Req() req: FastifyRequest) {
    return this.rider.availableDeliveries(req.user!);
  }

  @Get('deliveries')
  mine(@Req() req: FastifyRequest) {
    return this.rider.myDeliveries(req.user!);
  }

  @Get('profile')
  profile(@Req() req: FastifyRequest) {
    return this.rider.getProfile(req.user!);
  }

  @Patch('profile')
  updateProfile(@Req() req: FastifyRequest, @Body() dto: RiderProfileDto) {
    return this.rider.updateProfile(req.user!, dto);
  }

  @Post('deliveries/:orderId/reject')
  reject(@Req() req: FastifyRequest, @Param('orderId') orderId: string) {
    return this.rider.rejectDelivery(req.user!, orderId);
  }

  @Post('deliveries/:orderId/accept')
  accept(@Req() req: FastifyRequest, @Param('orderId') orderId: string) {
    return this.rider.acceptDelivery(req.user!, orderId);
  }

  @Patch('deliveries/:orderId/status')
  updateStatus(
    @Req() req: FastifyRequest,
    @Param('orderId') orderId: string,
    @Body() dto: DeliveryStatusDto,
  ) {
    return this.rider.updateDeliveryStatus(req.user!, orderId, dto.status);
  }

  @Get('stats')
  stats(@Req() req: FastifyRequest) {
    return this.rider.stats(req.user!);
  }

  @Post('location')
  location(@Req() req: FastifyRequest, @Body() dto: LocationDto) {
    return this.rider.updateLocation(req.user!, dto);
  }
}
