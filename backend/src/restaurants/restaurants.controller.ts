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

  @Get('offers')
  activeOffers() {
    return this.restaurants.activeOffers();
  }

  @Get('most-ordered')
  mostOrdered() {
    return this.restaurants.mostOrdered();
  }

  @Get(':id')
  byId(@Param('id') id: string) {
    return this.restaurants.byId(id);
  }

  @Get('menu-items/:itemId/ratings')
  itemRatings(@Param('itemId') itemId: string) {
    return this.restaurants.itemRatings(itemId);
  }

  @Get(':id/reviews')
  reviews(@Param('id') id: string) {
    return this.restaurants.reviews(id);
  }
}
