import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthService, IssuedTokens } from './auth.service';
import { LoginDto, RegisterDto } from './dto';
import { JwtAuthGuard } from './guards';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  private meta(req: FastifyRequest) {
    return { userAgent: req.headers['user-agent'], ip: req.ip };
  }

  private sendTokens(reply: FastifyReply, issued: IssuedTokens, status = 200) {
    const secure = this.config.get<string>('COOKIE_SECURE') === 'true';
    const ttlDays = Number(this.config.get<string>('REFRESH_TOKEN_TTL_DAYS') ?? 30);
    reply
      .status(status)
      .setCookie('access_token', issued.accessToken, {
        httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 15 * 60,
      })
      .setCookie('refresh_token', issued.refreshToken, {
        httpOnly: true, sameSite: 'lax', secure, path: '/auth',
        maxAge: ttlDays * 24 * 60 * 60,
      })
      .send({ user: issued.user, accessToken: issued.accessToken });
  }

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async register(@Body() dto: RegisterDto, @Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    this.sendTokens(reply, await this.auth.register(dto, this.meta(req)), 201);
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    this.sendTokens(reply, await this.auth.login(dto, this.meta(req)));
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const token = (req.cookies as Record<string, string> | undefined)?.refresh_token;
    this.sendTokens(reply, await this.auth.refresh(token, this.meta(req)));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const token = (req.cookies as Record<string, string> | undefined)?.refresh_token;
    await this.auth.logout(token);
    reply
      .clearCookie('access_token', { path: '/' })
      .clearCookie('refresh_token', { path: '/auth' })
      .send();
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  me(@Req() req: FastifyRequest) {
    return this.auth.me(req.user!.id);
  }
}
