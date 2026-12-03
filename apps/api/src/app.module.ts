import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ApiController, PublicController } from './http/api.controller';
import { AuthController, TeamController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth';

@Module({
  controllers: [PublicController, ApiController, AuthController, TeamController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
