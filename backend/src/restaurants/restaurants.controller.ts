import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RestaurantsService } from './restaurants.service';

@ApiTags('restaurants')
@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Get()
  list() {
    return this.restaurants.list();
  }

  @Get(':id')
  byId(@Param('id') id: string) {
    return this.restaurants.byId(id);
  }

  @Get(':id/reviews')
  reviews(@Param('id') id: string) {
    return this.restaurants.reviews(id);
  }
}
