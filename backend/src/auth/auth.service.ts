import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { refreshTokens, users, type User } from '../db/schema';
import { LoginDto, RegisterDto } from './dto';
import type { AccessTokenPayload, AuthenticatedUser } from './auth.types';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private toPublicUser(user: User): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
    };
  }

  async register(dto: RegisterDto, meta: { userAgent?: string; ip?: string }) {
    const email = dto.email.trim().toLowerCase();
    const role = dto.role ?? 'CUSTOMER';
    if (role === 'ADMIN') {
      throw new ForbiddenException('Admin accounts cannot be self-registered');
    }
    const [existing] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing) throw new ConflictException('Email is already registered');

    const [user] = await this.db
      .insert(users)
      .values({
        email,
        fullName: dto.fullName.trim(),
        phone: dto.phone,
        passwordHash: await hash(dto.password),
        role,
        status: role === 'CUSTOMER' ? 'ACTIVE' : 'PENDING_APPROVAL',
      })
      .returning();
    return this.issueTokens(user, randomUUID(), meta);
  }

  async login(dto: LoginDto, meta: { userAgent?: string; ip?: string }) {
    const email = dto.email.trim().toLowerCase();
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    // Same error for unknown email and wrong password.
    if (!user || !(await verify(user.passwordHash, dto.password).catch(() => false))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.status === 'SUSPENDED') {
      throw new ForbiddenException('Account is suspended');
    }
    return this.issueTokens(user, randomUUID(), meta);
  }

  /**
   * Rotating refresh tokens with family reuse detection: presenting an
   * already-rotated token revokes the whole family.
   */
  async refresh(rawToken: string | undefined, meta: { userAgent?: string; ip?: string }) {
    if (!rawToken) throw new UnauthorizedException('Missing refresh token');
    const [record] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, sha256(rawToken)))
      .limit(1);
    if (!record) throw new UnauthorizedException('Invalid refresh token');

    if (record.revokedAt) {
      await this.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, record.familyId), isNull(refreshTokens.revokedAt)));
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    if (record.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }
    const [user] = await this.db.select().from(users).where(eq(users.id, record.userId)).limit(1);
    if (!user || user.status === 'SUSPENDED') {
      throw new ForbiddenException('Account is suspended');
    }

    const issued = await this.issueTokens(user, record.familyId, meta);
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date(), replacedBy: sha256(issued.refreshToken) })
      .where(eq(refreshTokens.id, record.id));
    return issued;
  }

  async logout(rawToken: string | undefined) {
    if (!rawToken) return;
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.tokenHash, sha256(rawToken)), isNull(refreshTokens.revokedAt)));
  }

  async me(userId: string): Promise<AuthenticatedUser> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new UnauthorizedException('Account no longer exists');
    return this.toPublicUser(user);
  }

  private async issueTokens(
    user: User,
    familyId: string,
    meta: { userAgent?: string; ip?: string },
  ): Promise<IssuedTokens> {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, role: user.role };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: Number(this.config.get<string>('ACCESS_TOKEN_TTL_MINUTES') ?? 15) * 60,
    });

    const refreshToken = randomBytes(48).toString('base64url');
    const ttlDays = Number(this.config.get<string>('REFRESH_TOKEN_TTL_DAYS') ?? 30);
    await this.db.insert(refreshTokens).values({
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId,
      expiresAt: new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000),
      userAgent: meta.userAgent,
      ipAddress: meta.ip,
    });

    return { accessToken, refreshToken, user: this.toPublicUser(user) };
  }
}
