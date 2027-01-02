import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';

@Module({
  controllers: [AuthController, DevicesController],
  providers: [AuthService, DevicesService, AuthGuard],
  exports: [AuthGuard],
})
export class AuthModule {}
