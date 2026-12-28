import { Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import { PaymentsService } from './payments.service';

class InitiatePaymobDto {
  @ApiProperty({ required: false, example: '01012345678', description: 'Wallet number (Vodafone Cash etc.)' })
  @IsOptional() @IsString() @Length(7, 20) walletPhone?: string;
}

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('orders/:orderId/intent')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('CUSTOMER')
  createIntent(@Req() req: FastifyRequest, @Param('orderId') orderId: string) {
    return this.payments.createIntent(req.user!, orderId);
  }

  @Get('methods')
  methods() {
    return this.payments.availableMethods();
  }

  @Post('orders/:orderId/paymob')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('CUSTOMER')
  initiatePaymob(@Req() req: FastifyRequest, @Param('orderId') orderId: string, @Body() dto: InitiatePaymobDto) {
    return this.payments.initiatePaymob(req.user!, orderId, dto.walletPhone);
  }

  /** Paymob calls this; authenticated by HMAC, not by JWT. */
  @Post('paymob/webhook')
  paymobWebhook(@Body() body: { type?: string; obj?: Record<string, any> }, @Query('hmac') hmac?: string) {
    return this.payments.handlePaymobCallback(body, hmac);
  }

  @Get('orders/:orderId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  status(@Req() req: FastifyRequest, @Param('orderId') orderId: string) {
    return this.payments.paymentStatus(req.user!, orderId);
  }

  /** Stripe calls this; authenticated by webhook signature, not by JWT. */
  @Post('webhook')
  webhook(@Req() req: FastifyRequest & { rawBody?: Buffer }, @Headers('stripe-signature') signature?: string) {
    return this.payments.handleWebhook(req.rawBody, signature);
  }
}
