import { Controller, Get, Headers, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import { PaymentsService } from './payments.service';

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
