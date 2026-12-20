import { Body, Controller, Get, Headers, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import { ApplyOffersDto, ApplyPromoDto, CreateOrderDto, UpdateOrderStatusDto } from './dto';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('orders')
  @Roles('CUSTOMER')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  create(
    @Req() req: FastifyRequest,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.orders.createOrder(req.user!, dto, idempotencyKey);
  }

  @Get('orders')
  list(@Req() req: FastifyRequest) {
    return this.orders.listOrders(req.user!);
  }

  @Get('orders/:id')
  byId(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.orders.getOrder(req.user!, id);
  }

  @Patch('orders/:id/status')
  updateStatus(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.orders.updateStatus(req.user!, id, dto.status);
  }

  @Post('promos/apply')
  applyPromo(@Req() req: FastifyRequest, @Body() dto: ApplyPromoDto) {
    return this.orders.applyPromo(req.user!, dto);
  }

  @Post('offers/apply')
  applyOffers(@Body() dto: ApplyOffersDto) {
    return this.orders.applyOffers(dto);
  }
}
