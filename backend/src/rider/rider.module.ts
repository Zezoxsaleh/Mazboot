import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { RiderController } from './rider.controller';
import { RiderService } from './rider.service';

@Module({
  imports: [AuthModule, OrdersModule],
  controllers: [RiderController],
  providers: [RiderService],
})
export class RiderModule {}
