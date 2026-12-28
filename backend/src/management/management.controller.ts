import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import {
  AddonGroupDto,
  AssignRiderDto,
  AssignOwnerDto,
  CreateRestaurantDto,
  MenuItemDto,
  OfferDto,
  RatingDto,
  ReviewDto,
  SetRestaurantStatusDto,
  SetUserStatusDto,
  SubscribeDto,
  UpdateRestaurantDto,
  UploadImageDto,
} from './dto';
import { ManagementService } from './management.service';

@ApiTags('management')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class ManagementController {
  constructor(private readonly management: ManagementService) {}

  // Owner
  @Post('owner/restaurants')
  @Roles('OWNER')
  createRestaurant(@Req() req: FastifyRequest, @Body() dto: CreateRestaurantDto) {
    return this.management.createRestaurant(req.user!, dto);
  }

  @Get('owner/restaurants')
  @Roles('OWNER', 'ADMIN')
  myRestaurants(@Req() req: FastifyRequest) {
    return this.management.myRestaurants(req.user!);
  }

  @Patch('owner/restaurants/:id')
  @Roles('OWNER', 'ADMIN')
  updateRestaurant(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: UpdateRestaurantDto) {
    return this.management.updateRestaurant(req.user!, id, dto);
  }

  @Post('owner/restaurants/:id/menu')
  @Roles('OWNER', 'ADMIN')
  addMenuItem(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: MenuItemDto) {
    return this.management.addMenuItem(req.user!, id, dto);
  }

  @Put('owner/restaurants/:id/menu/:itemId')
  @Roles('OWNER', 'ADMIN')
  updateMenuItem(@Req() req: FastifyRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() dto: MenuItemDto) {
    return this.management.updateMenuItem(req.user!, id, itemId, dto);
  }

  @Delete('owner/restaurants/:id/menu/:itemId')
  @Roles('OWNER', 'ADMIN')
  deleteMenuItem(@Req() req: FastifyRequest, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.management.deleteMenuItem(req.user!, id, itemId);
  }

  @Get('owner/restaurants/:id/addon-groups')
  @Roles('OWNER', 'ADMIN')
  listAddonGroups(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.listAddonGroups(req.user!, id);
  }

  @Post('owner/restaurants/:id/addon-groups')
  @Roles('OWNER', 'ADMIN')
  createAddonGroup(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: AddonGroupDto) {
    return this.management.createAddonGroup(req.user!, id, dto);
  }

  @Delete('owner/restaurants/:id/addon-groups/:groupId')
  @Roles('OWNER', 'ADMIN')
  deleteAddonGroup(@Req() req: FastifyRequest, @Param('id') id: string, @Param('groupId') groupId: string) {
    return this.management.deleteAddonGroup(req.user!, id, groupId);
  }

  @Post('owner/uploads/image')
  @Roles('OWNER', 'ADMIN')
  uploadImage(@Req() req: FastifyRequest, @Body() dto: UploadImageDto) {
    return this.management.uploadImage(req.user!, dto.dataUrl);
  }

  @Post('owner/restaurants/:id/offers')
  @Roles('OWNER', 'ADMIN')
  addOffer(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: OfferDto) {
    return this.management.addOffer(req.user!, id, dto);
  }

  @Put('owner/restaurants/:id/offers/:offerId')
  @Roles('OWNER', 'ADMIN')
  updateOffer(@Req() req: FastifyRequest, @Param('id') id: string, @Param('offerId') offerId: string, @Body() dto: OfferDto) {
    return this.management.updateOffer(req.user!, id, offerId, dto);
  }

  @Delete('owner/restaurants/:id/offers/:offerId')
  @Roles('OWNER', 'ADMIN')
  deleteOffer(@Req() req: FastifyRequest, @Param('id') id: string, @Param('offerId') offerId: string) {
    return this.management.deleteOffer(req.user!, id, offerId);
  }

  @Get('subscription-plans')
  listPlans() {
    return this.management.listPlans();
  }

  @Get('owner/restaurants/:id/subscription')
  @Roles('OWNER', 'ADMIN')
  subscription(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.subscription(req.user!, id);
  }

  @Post('owner/restaurants/:id/subscription')
  @Roles('OWNER', 'ADMIN')
  subscribe(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: SubscribeDto) {
    return this.management.subscribe(req.user!, id, dto.planId);
  }

  @Delete('owner/restaurants/:id/subscription')
  @Roles('OWNER', 'ADMIN')
  cancelSubscription(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.cancelSubscription(req.user!, id);
  }

  @Get('owner/restaurants/:id/riders')
  @Roles('OWNER', 'ADMIN')
  listRiders(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.listRestaurantRiders(req.user!, id);
  }

  @Post('owner/restaurants/:id/riders')
  @Roles('OWNER', 'ADMIN')
  assignRider(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: AssignRiderDto) {
    return this.management.assignRestaurantRider(req.user!, id, dto.email);
  }

  @Delete('owner/restaurants/:id/riders/:riderUserId')
  @Roles('OWNER', 'ADMIN')
  removeRider(@Req() req: FastifyRequest, @Param('id') id: string, @Param('riderUserId') riderUserId: string) {
    return this.management.removeRestaurantRider(req.user!, id, riderUserId);
  }

  @Get('owner/restaurants/:id/reports/summary')
  @Roles('OWNER', 'ADMIN')
  salesSummary(@Req() req: FastifyRequest, @Param('id') id: string, @Query('days') days?: string) {
    return this.management.salesSummary(req.user!, id, Math.min(90, Math.max(1, Number(days) || 30)));
  }

  @Get('owner/restaurants/:id/insights')
  @Roles('OWNER', 'ADMIN')
  insights(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.insights(req.user!, id);
  }

  @Get('owner/restaurants/:id/reports/monthly')
  @Roles('OWNER', 'ADMIN')
  monthlyReport(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    const now = new Date();
    return this.management.monthlyReport(
      req.user!,
      id,
      year ? Number(year) : now.getUTCFullYear(),
      month ? Number(month) : now.getUTCMonth() + 1,
    );
  }

  // Admin
  @Get('admin/users')
  @Roles('ADMIN')
  listUsers(@Query('status') status?: string) {
    return this.management.listUsers(status);
  }

  @Patch('admin/users/:id/status')
  @Roles('ADMIN')
  setUserStatus(@Param('id') id: string, @Body() dto: SetUserStatusDto) {
    return this.management.setUserStatus(id, dto.status);
  }

  @Get('admin/restaurants-with-owners')
  @Roles('ADMIN')
  restaurantsWithOwners() {
    return this.management.restaurantsWithOwners();
  }

  @Post('admin/restaurants/:id/owner')
  @Roles('ADMIN')
  assignOwner(@Param('id') id: string, @Body() dto: AssignOwnerDto) {
    return this.management.assignOwner(id, dto);
  }

  @Delete('admin/restaurants/:id/owner')
  @Roles('ADMIN')
  removeOwner(@Param('id') id: string) {
    return this.management.removeOwner(id);
  }

  @Patch('admin/restaurants/:id/status')
  @Roles('ADMIN')
  setRestaurantStatus(@Param('id') id: string, @Body() dto: SetRestaurantStatusDto) {
    return this.management.setRestaurantStatus(id, dto.status);
  }

  // Customer: reviews, ratings, favourites, notifications
  @Post('restaurants/:id/reviews')
  @Roles('CUSTOMER')
  addReview(@Req() req: FastifyRequest, @Param('id') id: string, @Body() dto: ReviewDto) {
    return this.management.addReview(req.user!, id, dto);
  }

  @Get('restaurants/:id/rating-eligibility')
  @Roles('CUSTOMER')
  ratingEligibility(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.ratingEligibility(req.user!, id);
  }

  @Post('menu-items/:itemId/ratings')
  @Roles('CUSTOMER')
  addItemRating(
    @Req() req: FastifyRequest,
    @Param('itemId') itemId: string,
    @Body() dto: ReviewDto,
  ) {
    return this.management.addItemRating(req.user!, itemId, dto);
  }

  @Post('ratings')
  @Roles('CUSTOMER')
  addRating(@Req() req: FastifyRequest, @Body() dto: RatingDto) {
    return this.management.addRating(req.user!, dto);
  }

  @Get('ratings')
  @Roles('CUSTOMER')
  myRatings(@Req() req: FastifyRequest) {
    return this.management.myRatings(req.user!);
  }

  @Get('favourites')
  listFavourites(@Req() req: FastifyRequest) {
    return this.management.listFavourites(req.user!);
  }

  @Post('favourites/:restaurantId')
  addFavourite(@Req() req: FastifyRequest, @Param('restaurantId') restaurantId: string) {
    return this.management.addFavourite(req.user!, restaurantId);
  }

  @Delete('favourites/:restaurantId')
  removeFavourite(@Req() req: FastifyRequest, @Param('restaurantId') restaurantId: string) {
    return this.management.removeFavourite(req.user!, restaurantId);
  }

  @Get('notifications')
  listNotifications(@Req() req: FastifyRequest) {
    return this.management.listNotifications(req.user!);
  }

  @Patch('notifications/:id/read')
  markRead(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.management.markNotificationRead(req.user!, id);
  }

  @Post('notifications/read-all')
  markAllRead(@Req() req: FastifyRequest) {
    return this.management.markAllNotificationsRead(req.user!);
  }
}
